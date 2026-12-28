"use client";
import {useState} from "react";
import {api,ensureCsrf} from "@/lib/client";
export function PodcastPurgeRetry({initialPending,configured}:{initialPending:number;configured:boolean}){
 const [pending,setPending]=useState(initialPending),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 async function retry(){setBusy(true);setNotice("");try{
  await ensureCsrf();
  const result=await api<{attempted:number;purged:number;pending:number}>("/api/admin/podcast-readiness",{method:"POST",body:JSON.stringify({action:"retry_remote_purges",confirmed:true})});
  setPending(result.pending);setNotice(`Attempted ${result.attempted}; verified ${result.purged}. Remaining requests are retained until verified.`);
 }catch{setNotice("Retry unavailable. Pending requests remain retained.");}finally{setBusy(false);}}
 return <div className="stack"><p>Pending remote deletion receipts: {pending}</p><button type="button" disabled={busy||!configured} onClick={retry}>Retry authorized remote deletions</button><p role="status" aria-live="polite">{notice}</p><p>This retires expired or unauthorized unattached uploads and retries already authorized removal requests. It does not release any child safety hold or enable podcast hosting.</p></div>;
}
