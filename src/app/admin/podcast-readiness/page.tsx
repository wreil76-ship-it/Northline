import { forbidden, unauthorized } from "next/navigation";
import Link from "next/link";
import { isAdminUser } from "@/lib/admin";
import { getSessionFromCookies } from "@/lib/auth";
import { configuredDataDir } from "@/lib/data-dir";
import { podcastReadiness } from "@/lib/podcast-input";
export const dynamic="force-dynamic";
export default async function Readiness(){
 const session=await getSessionFromCookies();if(!session)unauthorized();if(!await isAdminUser(session.user))forbidden();
 const r=await podcastReadiness(configuredDataDir()),m=(n:number|null)=>n===null?"Unavailable":Math.floor(n/1048576)+" MiB";
 return <section className="panel stack"><h1>Podcast hosting readiness</h1><Link href="/admin">Back to Admin</Link><p>Hosting flag: {process.env.GIVER_PODCASTS_ENABLED==="1"?"Enabled":"Off"}</p><p>Current resource checks: {r.ready?"Ready":"Not ready"}</p><dl><dt>Data volume free (minimum 656 MiB)</dt><dd>{m(r.dataFreeBytes)}</dd><dt>Temporary storage free (minimum 284 MiB)</dt><dd>{m(r.tempFreeBytes)}</dd><dt>Available RAM (minimum 256 MiB)</dt><dd>{m(r.memoryAvailableBytes)}</dd><dt>Audio tools</dt><dd>{r.ffmpeg&&r.ffprobe?"Available":"Unavailable"}</dd></dl><p>These instantaneous resource checks are not approval to activate hosting or a billing guarantee. The flag remains a separate operator decision. Every upload repeats the checks, stops under memory pressure, and reserves storage before committing. No member data appears here.</p></section>;
}
