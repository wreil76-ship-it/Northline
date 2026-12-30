import Link from "next/link";
import {forbidden,unauthorized} from "next/navigation";
import {getSessionFromCookies} from "@/lib/auth";
import {ownAgePolicy} from "@/lib/age-policy";
import {isWordFilterOwner} from "@/lib/platform-word-filter";
import {BlockedWordsAdmin} from "./BlockedWordsAdmin";
export const dynamic="force-dynamic";
export default async function BlockedWordsPage(){
  const session=await getSessionFromCookies();if(!session)unauthorized();
  if(ownAgePolicy(session.user).access!=="normal"||!isWordFilterOwner(session.user.handle))forbidden();
  return <section className="panel stack"><Link href="/admin">Back to Admin</Link><h1>Blocked words and phrases</h1>    <p>Owner only. These exact words and phrases are blocked in new or edited posts, replies, Cabins and quote commentary, including posts limited to approved followers. Direct messages and profile fields are not checked. Existing posts and older quoted text are not changed or removed.</p>
    <p className="muted">Matching ignores case, compatibility characters, invisible formatting and repeated whitespace. Whole words and literal phrases only: innocent longer words are not blocked. A blocked word in a quotation is still blocked. Members are asked to edit; no automatic bans.</p>
<BlockedWordsAdmin/></section>;
}
