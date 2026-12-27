// Room-only, best-effort foreground presence. No database, history, names,
// handles, IPs, listening events, or cross-room presence. The server passes
// a digest of the authenticated account ID; tabs have random ephemeral IDs.
export const JUKEBOX_PRESENCE_TTL=75_000;
export type PresenceAction="heartbeat"|"leave";
type Tab={sequence:number;active:boolean;expires:number};
export class JukeboxPresence {
  private accounts=new Map<string,Map<string,Tab>>();
  private now:()=>number;
  private maxAccounts:number;
  private maxTabs:number;
  constructor(now=Date.now,maxAccounts=4096,maxTabs=8){this.now=now;this.maxAccounts=maxAccounts;this.maxTabs=maxTabs;}
  sweep(){
    const now=this.now();
    for(const [account,tabs] of this.accounts){
      for(const [tab,value] of tabs)if(value.expires<=now)tabs.delete(tab);
      if(tabs.size===0)this.accounts.delete(account);
    }
  }
  count(){
    this.sweep();
    let count=0;
    for(const tabs of this.accounts.values())if([...tabs.values()].some(tab=>tab.active))count++;
    return count;
  }
  update(account:string,tab:string,sequence:number,action:PresenceAction){
    this.sweep();
    let tabs=this.accounts.get(account);
    if(!tabs){
      if(this.accounts.size>=this.maxAccounts)return this.count();
      tabs=new Map();this.accounts.set(account,tabs);
    }
    const old=tabs.get(tab);
    if(old&&sequence<=old.sequence)return this.count();
    // Bound abuse without evicting a different live tab or revealing it.
    if(!old&&tabs.size>=this.maxTabs)return this.count();
    // A short-lived leave tombstone stops a delayed older heartbeat from
    // resurrecting a hidden/closed tab. It is never exposed or persisted.
    tabs.set(tab,{sequence,active:action==="heartbeat",expires:this.now()+JUKEBOX_PRESENCE_TTL});
    return this.count();
  }
}
export function validPresenceInput(value:Record<string,unknown>|null):value is {tabId:string;sequence:number;action:PresenceAction}{
  return Boolean(value&&Object.keys(value).length===3&&typeof value.tabId==="string"&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.tabId)&&
    typeof value.sequence==="number"&&Number.isSafeInteger(value.sequence)&&value.sequence>0&&
    (value.action==="heartbeat"||value.action==="leave"));
}
