#!/usr/bin/env python3
"""Provision only the approved Giv'er beta using a temporary ASC team key.
The protected upload script handles archive identity and entitlement verification.
Never revoke preexisting certificates or profiles, and never output credentials.
"""
import base64, hashlib, json, os, pathlib, plistlib, re, secrets, subprocess, sys, tempfile, time
from urllib import request, parse, error

BUNDLE = "ca.joingiver.app"
TAG = "refs/tags/giver-external-v1.0-rc4"
HOST = "https://api.appstoreconnect.apple.com"
def b64u(s):
    return base64.urlsafe_b64encode(s).rstrip(b"=")
def der_sig_to_raw(sig):
    # P-256 ECDSA signatures are short ASN.1 sequences of two integers.
    if len(sig) < 8 or sig[0] != 0x30 or sig[1] != len(sig)-2 or sig[2] != 2:
        raise ValueError("Unexpected ECDSA signature format")
    rlen = sig[3]
    r = sig[4:4+rlen]
    i = 4+rlen
    if i+2 > len(sig) or sig[i] != 2 or i+2+sig[i+1] != len(sig):
        raise ValueError("Unexpected ECDSA signature format")
    s = sig[i+2:]
    return int.from_bytes(r, "big").to_bytes(32, "big") + int.from_bytes(s, "big").to_bytes(32, "big")
def run(args, data=None):
    return subprocess.run(args, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True).stdout
def jwt(keyfile, kid, issuer):
    now = int(time.time())
    def encode(x): return b64u(json.dumps(x,separators=(",",":")).encode())
    msg = encode({"alg":"ES256","kid":kid,"typ":"JWT"})+b"."+encode({"iss":issuer,"iat":now,"exp":now+240,"aud":"appstoreconnect-v1"})
    der = run(["openssl","dgst","-sha256","-sign",str(keyfile)],msg)
    return (msg+b"."+b64u(der_sig_to_raw(der))).decode()
class AppleError(Exception):
    pass
class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None
def api(keyfile,kid,issuer,method,path,body=None):
    if not path.startswith("/v1/") or path.startswith("//"):
        raise ValueError("Invalid API path")
    req=request.Request(HOST+path, headers={"Authorization":"Bearer "+jwt(keyfile,kid,issuer),"Content-Type":"application/json","Accept":"application/json"},
        data=None if body is None else json.dumps(body).encode(),method=method)
    try:
        with request.build_opener(NoRedirect()).open(req, timeout=45) as res:
            return json.loads(res.read()) if res.status != 204 else None
    except error.HTTPError as exc:
        # Print only status and allowlisted error codes, never response details.
        try: codes=[x.get("code","") for x in json.loads(exc.read()).get("errors",[])]
        except Exception: codes=[]
        codes=[x for x in codes if re.fullmatch(r"[A-Z0-9_.-]{1,100}",x)]
        raise AppleError(f"Apple API {method} {path.split('?')[0]} returned HTTP {exc.code}: {', '.join(codes)}") from None
def select_exact(data,field):
    matches=[x for x in data["data"] if x.get("attributes",{}).get(field)==BUNDLE]
    if len(matches)!=1: raise ValueError("Expected exactly one Giv'er app identifier")
    return matches[0]["id"]
def main():
    if os.environ.get("GITHUB_REF")!=TAG or os.environ.get("GITHUB_REPOSITORY")!="wreil76-ship-it/Northline":
        raise SystemExit("Refusing non-approved signing ref.")
    key=os.environ.pop("GIVER_ASC_PRIVATE_KEY","").strip()
    kid=os.environ.pop("GIVER_ASC_KEY_ID","").strip()
    issuer=os.environ.pop("GIVER_ASC_ISSUER_ID","").strip()
    if not key.startswith("-----BEGIN PRIVATE KEY-----") or not key.endswith("-----END PRIVATE KEY-----"):
        raise SystemExit("Missing or invalid protected Apple private key.")
    if not re.fullmatch(r"[A-Z0-9]{10}",kid) or not re.fullmatch(r"[0-9a-fA-F-]{36}",issuer):
        raise SystemExit("Missing or invalid protected Apple key identifiers.")
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="giver-asc-",dir=os.environ["RUNNER_TEMP"]) as tmp:
        d=pathlib.Path(tmp)
        k=d/"asc.p8"
        k.write_text(key+"\n")
        def call(method,path,body=None): return api(k,kid,issuer,method,path,body)
        app=select_exact(call("GET","/v1/apps?"+parse.urlencode({"filter[bundleId]":BUNDLE,"limit":2})),"bundleId")
        bid=select_exact(call("GET","/v1/bundleIds?"+parse.urlencode({"filter[identifier]":BUNDLE,"limit":2})),"identifier")
        if not app or not bid: raise ValueError("Giv'er identifiers missing")
        print("Verified exact Giv'er app and bundle ID.",flush=True)
        run(["openssl","req","-new","-newkey","rsa:2048","-nodes","-subj","/CN=Giver RC4 TestFlight","-keyout",str(d/"cert.key"),"-out",str(d/"cert.csr")])
        cert_id=profile_id=None
        try:
            cert=call("POST","/v1/certificates",{"data":{"type":"certificates","attributes":{"certificateType":"DISTRIBUTION","csrContent":(d/"cert.csr").read_text()}}})["data"]
            cert_id=cert["id"]
            der=base64.b64decode(cert["attributes"]["certificateContent"],validate=True)
            (d/"cert.der").write_bytes(der)
            fingerprint=hashlib.sha1(der).hexdigest().upper()
            run(["openssl","x509","-inform","DER","-in",str(d/"cert.der"),"-out",str(d/"cert.pem")])
            subject=run(["openssl","x509","-in",str(d/"cert.pem"),"-noout","-subject","-nameopt","RFC2253"]).decode()
            mt=re.search(r"(?:^|,)OU=([A-Z0-9]{10})(?:,|$)",subject)
            if mt is None: raise ValueError("Distribution certificate team identifier absent")
            team=mt.group(1)
            print("Created new distribution certificate; existing certificates untouched.",flush=True)
            name="Giver RC4 TestFlight "+os.environ["GITHUB_RUN_NUMBER"]+"."+os.environ["GITHUB_RUN_ATTEMPT"]
            prof=call("POST","/v1/profiles",{"data":{"type":"profiles","attributes":{"name":name,"profileType":"IOS_APP_STORE"},"relationships":{"bundleId":{"data":{"type":"bundleIds","id":bid}},"certificates":{"data":[{"type":"certificates","id":cert_id}]}}}})["data"]
            profile_id=prof["id"]
            content=base64.b64decode(prof["attributes"]["profileContent"],validate=True)
            (d/"profile.mobileprovision").write_bytes(content)
            p=plistlib.loads(run(["security","cms","-D","-i",str(d/"profile.mobileprovision")]))
            ent=p["Entitlements"]
            if ent["application-identifier"]!=team+"."+BUNDLE or ent.get("aps-environment")!="production" or ent.get("get-task-allow") is not False or p.get("ProvisionedDevices") or p.get("ProvisionsAllDevices") or not any(hashlib.sha1(x).hexdigest().upper()==fingerprint for x in p["DeveloperCertificates"]):
                raise ValueError("New distribution profile does not meet approved entitlement checks")
            password=secrets.token_hex(24)
            pwfile=d/"p12-pass"
            pwfile.write_text(password)
            run(["openssl","pkcs12","-export","-inkey",str(d/"cert.key"),"-in",str(d/"cert.pem"),"-out",str(d/"cert.p12"),"-passout","file:"+str(pwfile),"-keypbe","PBE-SHA1-3DES","-certpbe","PBE-SHA1-3DES","-macalg","sha1"])
            payload={"team_id":team,"issuer_id":issuer,"key_id":kid,"private_key":key,"certificate_p12":base64.b64encode((d/"cert.p12").read_bytes()).decode(),"certificate_password":password,"certificate_sha1":fingerprint,"profile":base64.b64encode(content).decode(),"profile_uuid":p["UUID"]}
        except (AppleError,ValueError,KeyError,subprocess.CalledProcessError) as exc:
            # On setup failure clean ONLY newly created resources. Never revoke older resources.
            for kind,resource in (("profiles",profile_id),("certificates",cert_id)):
                if resource:
                    try: call("DELETE","/v1/"+kind+"/"+parse.quote(resource,safe=""))
                    except Exception: print("New "+kind+" cleanup needs manual attention.",flush=True)
            if isinstance(exc,AppleError): raise SystemExit(str(exc)) from None
            raise SystemExit("New signing material failed verification; upload stopped.") from None
        print("Verified new Giv'er distribution profile; starting protected archive and upload.",flush=True)
        # Do not revoke the newly created certificate/profile while Apple may be processing an upload.
        # The owner can revoke the API key and delete the protected secrets after execution.
        env=os.environ.copy()
        env["GIVER_TESTFLIGHT_AUTH"]=json.dumps(payload)
        subprocess.run(["bash","ios/scripts/upload-external-testflight.sh"],env=env,check=True)
if __name__=="__main__":
    try: main()
    except AppleError as exc: raise SystemExit(str(exc)) from None
    except subprocess.CalledProcessError: raise SystemExit("Protected signing or upload failed; inspect redacted workflow status.") from None
