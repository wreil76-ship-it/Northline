"use client";

import Link from "next/link";
import { FounderBadge } from "@/components/FounderBadge";
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent, type KeyboardEvent, type ReactNode } from "react";
import { api } from "@/lib/client";
import { CHILD_SAFETY_REPORT_CATEGORY, CHILD_SAFETY_REPORT_WARNING, REPORT_CATEGORIES } from "@/lib/report-categories";
import {CommunityGifAttachment,type CommunityGif} from "./CommunityGifAttachment";
import { GiphyMedia } from "./GiphyMedia";
import { Avatar } from "./Avatar";
import { useMe } from "./AppFrame";
import { usePostView } from "./usePostView";
import type { Reaction, ReactionCounts } from "@/lib/reactions";
import { ReactionButton } from "./ReactionButton";
import { PostPhoto } from "./PostPhoto";
import { PostPhotoGallery,orderedGalleryIds } from "./PostPhotoGallery";
import { RichText, timeAgo } from "./RichText";
import {publicLinkText,protectPublicLinks,PUBLIC_LINK_WARNING,PUBLIC_LINK_PLACEHOLDER} from "@/lib/public-link-privacy";
import { SocialVideoCard } from "./SocialVideoCard";
import { ContextNoteCard, ContextNoteSuggestionForm } from "./ContextNote";
import styles from "./PostCard.module.css";
import { Composer } from "./Composer";
import type { PublicContextNote } from "@/lib/context-note-policy";
import { POST_RETURN_KEY,readCurrentPostReturn,recordPostReturn,clearPostReturn,sameReturnPost,allowedReturnPost,returnScrollTop,type PostReturn,type ReturnFeedTab } from "@/lib/post-return";

export type Post = {
  id: string;
  replyToId?: string | null;
  cabinId?: string | null;
  cabinName?: string | null;
  body: string;
  createdAt: string;
  editedAt?: string | null;
  editUntil?: string | null;
  replyControl: string;
  province: string | null;
  hidden: boolean;
  removed: boolean;
  piiFlags: string[];
  contextNote?: PublicContextNote | null;
  canSuggestNote?: boolean;
  mediaId: string | null;
  photoIds?: string[];
  mediaKind?: "video" | "image" | null;
  mediaReviewStatus?: "pending" | "approved" | "rejected";
  giphyId?: string | null;
    communityGif?:CommunityGif|null;
    communityMeme?:CommunityGif|null;
  metadataStripped: boolean;
  author: {
    id: string;
    handle: string;
    displayName: string;
    founderBadge?: boolean;
    followStatus?: "accepted" | "pending" | null;
    avatarColor: string;
    avatarUrl?: string | null;
    province: string | null;
  };
  likeCount: number;
  reaction: Reaction | null;
  reactionCounts: ReactionCounts;
  boostCount: number;
  replyCount: number;
  viewCount?: number;
  liked: boolean;
  boosted: boolean;
  bookmarked: boolean;
  boostedBy: string | null;
  quote: null | {
    id: string;
    body: string;
    editedAt?: string | null;
    authorHandle: string;
    authorName: string;
    cabinId?: string | null;
    cabinName?: string | null;
    authorFounderBadge?: boolean;
    authorAvatarColor?: string;
    authorAvatarUrl?: string | null;
    removed: boolean;
    hidden?: boolean;
    unavailable?: boolean;
    mediaId?: string | null;
    photoIds?: string[];
    mediaKind?: "video" | "image" | null;
    mediaReviewStatus?: "pending" | "approved" | "rejected";
    giphyId?: string | null;
    communityGif?:CommunityGif|null;
    communityMeme?:CommunityGif|null;
  };
};

// Remove deleted items and redact any copies nested in visible quote cards.
export function applyPostUpdate(post: Post, next: Post): Post {
  if (post.id === next.id) return { ...next, boostedBy: post.boostedBy };
  if ((next.removed || next.hidden) && post.quote?.id === next.id) {
    return { ...post, quote: { ...post.quote, body: "", editedAt: null, removed: next.removed, hidden: true, unavailable: true,
      authorName: "", authorHandle: "", authorAvatarUrl: null, authorFounderBadge: false, cabinId: null, cabinName: null,
      mediaId: null, photoIds: [], mediaKind: null, giphyId: null,communityGif:null,communityMeme:null } };
  }
  if (next.editedAt && post.quote?.id === next.id && !post.quote.hidden && !post.quote.removed && !post.quote.unavailable) {
    return {...post, quote:{...post.quote,body:next.body,editedAt:next.editedAt}};
  }
  return post;
}

export function updatePostList(posts: Post[], next: Post): Post[] {
  return posts.map((post) => applyPostUpdate(post, next)).filter((post) => !post.removed);
}

export function addReplyCount(post: Post, parentId: string): Post {
  return post.id === parentId && !post.removed ? { ...post, replyCount: post.replyCount + 1 } : post;
}

// Small, consistent outlines keep the common social actions easy to scan.
// Text and accessible names remain present; the glyphs are decorative.
function PostActionIcon({ name }: {name: "boost" | "reply" | "quote" | "bookmark" | "report"}) {
  const paths = {
    boost: "M4 7h12l-3-3m3 3-3 3M16 13H4l3 3m-3-3 3-3",
    reply: "M17 9.5a6.5 6.5 0 0 1-6.5 6.5H4l1.6-3.5A6.5 6.5 0 1 1 17 9.5Z",
    quote: "M4 6h5v4H6v4H3v-4c0-2 1-4 1-4Zm9 0h5v4h-3v4h-3v-4c0-2 1-4 1-4Z",
    bookmark: "M5 3h10v14l-5-3-5 3V3Z",
    report: "M5 17V3m0 1h10l-2 3 2 3H5",
  };
  return <svg className="post-action-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}

function revealControl(element:HTMLElement|null|undefined) {
  if (!element) return;
  const rect=element.getBoundingClientRect();
  const height=window.visualViewport?.height??window.innerHeight;
  if (rect.top>=height || rect.bottom<=0) element.scrollIntoView({block:"nearest",behavior:"auto"});
}

export function PostCard({
  post,
  onChange,
  onQuotePosted,
  authorAction,
  trackCampfire,
  onReplyPosted,
  replyInitiallyOpen = false,
  returnFeedTab,
}: {
  post: Post;
  onChange?: (post: Post) => void;
  onQuotePosted?: (quote: Post) => void;
  authorAction?: ReactNode;
  trackCampfire?: boolean;
  onReplyPosted?: (reply: Post) => void;
  replyInitiallyOpen?: boolean;
  returnFeedTab?: ReturnFeedTab;
}) {
  const { me } = useMe();
  const cardRef = useRef<HTMLElement>(null);
  const originalAnchor = useRef<HTMLAnchorElement>(null);
  const postAnchor = useRef<HTMLAnchorElement>(null);
  const accountId = me?.id;
  const { header, count } = usePostView(post.id, post.viewCount ?? 0, me?.id ?? null,
    Boolean(me && me.handle !== post.author.handle && !post.hidden && !post.removed));
  const [reporting, setReporting] = useState(false);
  const reportId = useId();
  const [composeMode, setComposeMode] = useState<"reply" | "quote" | null>(replyInitiallyOpen ? "reply" : null);
  const [focusComposer, setFocusComposer] = useState(false);
  const [composeStatus, setComposeStatus] = useState("");
  const [quoteLink, setQuoteLink] = useState<string | null>(null);
  const draft = useRef({ dirty: false, busy: false });
  const acceptsDraftUpdates = useRef(Boolean(replyInitiallyOpen));
  const [composerBusy, setComposerBusy] = useState(false);
  const replyButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuRegion = useRef<HTMLDivElement>(null);
  const menuItems = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const noteId = useId();
  const [menuOpen,setMenuOpen] = useState(false);
  const [noteOpen,setNoteOpen] = useState(false);
  const [noteSent,setNoteSent] = useState(false);
  const [copyLinkError,setCopyLinkError] = useState("");
  const reportForm = useRef<HTMLDivElement>(null);
  const skipCardClick = useRef(false);
  const canNavigate = !post.hidden && !post.removed;
  function dismissMenu(restoreFocus=false) {
    setMenuOpen(false);
    if (restoreFocus) menuButton.current?.focus({preventScroll:true});
  }
  function returnToMore() {
    window.requestAnimationFrame(()=>{
      menuButton.current?.focus({preventScroll:true});revealControl(menuButton.current);
    });
  }
  useEffect(()=>{
    if (!menuOpen) return;
    const menu=menuItems.current,trigger=menuButton.current;
    const viewport=window.visualViewport;
    let frame=0;
    function positionMenu(){
      if(!menu||!trigger)return;
      // Fixed positioning escapes the main column's overflow:clip, which
      // otherwise cuts off actions on a short (e.g. last-in-Cabin) post.
      const bounds=trigger.getBoundingClientRect();
      const viewTop=viewport?.offsetTop??0,viewLeft=viewport?.offsetLeft??0;
      const viewRight=viewLeft+(viewport?.width??window.innerWidth);
      const viewBottom=viewTop+(viewport?.height??window.innerHeight);
      let top=viewTop+8,bottom=viewBottom-8;
      // Keep the menu inside the actual visible area, not underneath sticky
      // headers or the fixed mobile nav (including its safe-area padding).
      const nav=document.querySelector<HTMLElement>(".mobile-nav");
      if(nav&&getComputedStyle(nav).position==="fixed"&&nav.getClientRects().length){
        const navRect=nav.getBoundingClientRect();
        if(navRect.bottom>=viewBottom-1&&navRect.top<bottom)bottom=Math.max(top,navRect.top-4);
      }
      const title=trigger.closest(".main")?.querySelector<HTMLElement>(".topbar");
      if(title&&getComputedStyle(title).position==="sticky"){
        const titleRect=title.getBoundingClientRect();
        if(titleRect.top<=viewTop+8&&titleRect.bottom>top)top=Math.min(bottom,titleRect.bottom+4);
      }
      // If the keyboard or browser chrome leaves an unusually tiny band,
      // keep the whole available viewport rather than a zero-height menu.
      if(bottom-top<52){top=viewTop+4;bottom=viewBottom-4;}
      if(bounds.bottom<=viewTop||bounds.top>=viewBottom){setMenuOpen(false);return;}
      const width=Math.max(1,Math.min(236,viewRight-viewLeft-16));
      menu.style.width=width+"px";
      menu.style.left=Math.max(viewLeft+8,Math.min(bounds.right-width,viewRight-width-8))+"px";
      const gap=4,below=Math.max(0,bottom-bounds.bottom-gap),above=Math.max(0,bounds.top-gap-top);
      const desired=menu.scrollHeight+2;
      const placeAbove=desired>below&&above>below;
      // Prefer the larger side. In very short viewports allow the scrollable
      // menu to overlap the trigger rather than clip its last action.
      const room=placeAbove?above:below;
      const available=Math.max(1,bottom-top);
      const height=Math.min(desired,room>=52?room:available);
      const menuTop=room>=52?(placeAbove?bounds.top-gap-height:bounds.bottom+gap):Math.max(top,Math.min(bounds.top,bottom-height));
      menu.style.maxHeight=height+"px";
      menu.style.top=Math.max(top,Math.min(menuTop,bottom-height))+"px";
    }
    function schedulePosition(event?:Event){
      // Scrolling inside the action menu itself must not reset its scroll.
      if(event?.target instanceof Node&&menu?.contains(event.target))return;
      if(frame)return;
      frame=window.requestAnimationFrame(()=>{frame=0;positionMenu();});
    }
    positionMenu();
    menu?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({preventScroll:true});
    window.addEventListener("resize",schedulePosition);
    window.addEventListener("scroll",schedulePosition,true);
    viewport?.addEventListener("resize",schedulePosition);
    viewport?.addEventListener("scroll",schedulePosition);
    function outside(event:PointerEvent) {
      if (!menuRegion.current?.contains(event.target as Node)) {
        if (cardRef.current?.contains(event.target as Node)) skipCardClick.current=true;
        setMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown",outside);
    return ()=>{
      document.removeEventListener("pointerdown",outside);
      window.removeEventListener("resize",schedulePosition);
      window.removeEventListener("scroll",schedulePosition,true);
      viewport?.removeEventListener("resize",schedulePosition);
      viewport?.removeEventListener("scroll",schedulePosition);
      if(frame)window.cancelAnimationFrame(frame);
    };
  },[menuOpen]);
  useEffect(()=>{
    if (reporting) {
      const target=reportForm.current?.querySelector<HTMLSelectElement>("select");
      target?.focus({preventScroll:true});revealControl(target);
    }
  },[reporting]);
  useEffect(()=>{
    setMenuOpen(false);setNoteOpen(false);setNoteSent(false);setCopyLinkError("");
  },[post.id,accountId]);
  function menuKeys(event:KeyboardEvent<HTMLDivElement>) {
    if (!menuOpen) return;
    if (event.key==="Escape") {event.preventDefault();event.stopPropagation();dismissMenu(true);return;}
    if (!["ArrowDown","ArrowUp","Home","End"].includes(event.key)) return;
    const entries=Array.from(menuItems.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")??[]);
    if (!entries.length) return;
    event.preventDefault();
    const current=entries.indexOf(document.activeElement as HTMLButtonElement);
    const next=event.key==="Home"?0:event.key==="End"?entries.length-1:
      event.key==="ArrowDown"?(current+1)%entries.length:(current<=0?entries.length-1:current-1);
    const item=entries[next];item.focus({preventScroll:true});
    const menu=menuItems.current;
    if(menu){
      const outer=menu.getBoundingClientRect(),inner=item.getBoundingClientRect();
      if(inner.top<outer.top)menu.scrollTop+=inner.top-outer.top;
      else if(inner.bottom>outer.bottom)menu.scrollTop+=inner.bottom-outer.bottom;
    }
  }
  function openCard(event:MouseEvent<HTMLElement>) {
    // A real anchor remains the keyboard/context-menu/new-tab entry point.
    // Delegate blank-area clicks to it only. Never turn selection, controls,
    // attachment interactions, forms or a dismissed menu into navigation.
    if (skipCardClick.current) {skipCardClick.current=false;return;}
    if (!canNavigate || editing || composeMode || reporting || noteOpen || menuOpen ||
        repairPreview || event.defaultPrevented || event.button!==0 || event.detail===0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        !event.currentTarget.contains(event.target as Node)) return;
    const target=event.target instanceof Element?event.target:null;
    if(!target || target.closest('a,button,input,textarea,select,label,form,summary,[role="button"],[role="link"],[contenteditable],video,audio,img,iframe,dialog,[data-post-interactive],.media,.photo-grid,.giphy-media,.social-video-card,.quote,.context-note,.post-action-controls,.inline-reply')) return;
    const selection=window.getSelection();
    if(selection&&!selection.isCollapsed)return;
    postAnchor.current?.click();
  }
  async function copyPostLink() {
    if (!me || !canNavigate) return;
    // Copy the conversation itself, never the embedded media, a tracking URL
    // or the current browser origin. The existing thread still checks access.
    const link = `https://joingiver.ca/p/${encodeURIComponent(post.id)}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopyLinkError("");setMessage("Post link copied.");
    } catch {
      setMessage("");setCopyLinkError("Couldn’t copy the post link. Press and hold or right-click the time beside the name to copy its link.");
    }
  }
  const composeSection = useRef<HTMLElement>(null);
  const composeId = useId();
  useEffect(()=>{
    if(composeMode!=="quote"||!focusComposer)return;
    const frame=window.requestAnimationFrame(()=>revealControl(composeSection.current?.querySelector("textarea")));
    return ()=>window.cancelAnimationFrame(frame);
  },[composeMode,focusComposer]);
  const [category, setCategory] = useState("doxxing");
  const [details, setDetails] = useState("");
  const [message, setMessage] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deleteLock = useRef(false);
  const canDelete = me?.id === post.author.id && !post.removed;
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState("");
  const [editVersion, setEditVersion] = useState<string|null>(null);
  const [editError, setEditError] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [confirmEditPii, setConfirmEditPii] = useState(false);
  const editLock = useRef(false);
  const [editWindowOpen, setEditWindowOpen] = useState(false);
  useEffect(() => {
    const deadline = Date.parse(post.editUntil ?? "");
    const remaining = deadline - Date.now();
    const allowed = canDelete && !post.hidden && Number.isFinite(remaining) && remaining > 0;
    setEditWindowOpen(allowed);
    if (!allowed) return;
    const timer = window.setTimeout(() => setEditWindowOpen(false), remaining);
    return () => window.clearTimeout(timer);
  }, [canDelete, post.hidden, post.id, post.editUntil]);
  const canEdit = canDelete && !post.hidden && editWindowOpen && !deleting;
  const canRepair=canDelete&&!post.hidden&&!deleting&&!editing&&post.body.includes(PUBLIC_LINK_PLACEHOLDER);
  const [repairBusy,setRepairBusy]=useState(false);
  const [repairPreview,setRepairPreview]=useState<{url:string;ticket:string}|null>(null);
  const [repairError,setRepairError]=useState("");
  const repairLock=useRef(false);
  useEffect(()=>{setRepairPreview(null);setRepairError("");},[post.id,post.body,post.editedAt,me?.id]);
  async function startRepair(){
    if(!canRepair||repairLock.current||draft.current.busy)return;
    repairLock.current=true;setRepairBusy(true);setRepairError("");setRepairPreview(null);
    try{
      const result=await api<{url:string;ticket:string}>(`/api/posts/${encodeURIComponent(post.id)}/repair-link`,{method:"POST",body:JSON.stringify({action:"preview",consent:true})});
      setRepairPreview(result);
    }catch(err){setRepairError((err as Error).message);}
    finally{repairLock.current=false;setRepairBusy(false);}
  }
  async function confirmRepair(){
    if(!canRepair||!repairPreview||repairLock.current)return;
    repairLock.current=true;setRepairBusy(true);setRepairError("");
    try{
      const result=await api<{post:Post}>(`/api/posts/${encodeURIComponent(post.id)}/repair-link`,{method:"POST",body:JSON.stringify({action:"confirm",ticket:repairPreview.ticket})});
      setRepairPreview(null);onChange?.(result.post);setMessage("Hidden link repaired. Your original post is preserved.");
    }catch(err){setRepairError((err as Error).message);setRepairPreview(null);}
    finally{repairLock.current=false;setRepairBusy(false);}
  }
  function openEditor() {
    if (!canEdit || editLock.current || repairLock.current || draft.current.busy) return;
    if (composeMode && draft.current.dirty && !window.confirm("Discard this draft before editing?")) return;
    if (composeMode) closeComposer();
    setEditBody(post.body);
    setEditVersion(post.editedAt ?? null);
    setConfirmEditPii(false);
    setEditError("");
    setEditing(true);
  }
  async function saveEdit() {
    if (!canEdit || editLock.current) return;
    editLock.current = true;
    setEditSaving(true);
    setEditError("");
    try {
      const result = await api<{post:Post}>(`/api/posts/${encodeURIComponent(post.id)}`,{
        method:"PATCH",body:JSON.stringify({body:editBody,expectedEditedAt:editVersion,confirmPii:confirmEditPii}),
      });
      onChange?.(result.post);
      setEditing(false);
      setMessage("Post updated.");
      returnToMore();
    } catch (err) {
      const failure = err as Error & {piiFlags?:string[]};
      setEditError(failure.message);
      if (failure.piiFlags?.length) setConfirmEditPii(true);
      if (failure.message.includes("editing window has closed")) setEditWindowOpen(false);
    } finally {
      editLock.current=false;
      setEditSaving(false);
    }
  }

  const canComposeInline = Boolean(me && !post.hidden && !post.removed && !deleting && !editing);

  // Next's saved scroll may clamp before fresh client data arrives. Both
  // Open and Open original remember the exact current history entry.
  useEffect(() => {
    if (!accountId || !cardRef.current) return;
    const marker=readCurrentPostReturn(accountId);
    if (!marker) {
      if (window.history.state?.[POST_RETURN_KEY]) clearPostReturn(window.history);
      return;
    }
    if (!sameReturnPost(marker,post)) return;
    if (!allowedReturnPost(marker,post)) {clearPostReturn(window.history,marker);return;}
    const frame=window.requestAnimationFrame(() => {
      const current=readCurrentPostReturn(accountId);
      if (!current || current.createdAt!==marker.createdAt || !sameReturnPost(current,post)) return;
      const anchor=marker.kind==="quote"?originalAnchor.current:postAnchor.current;
      const target=anchor??cardRef.current;
      if (!target) return;
      window.scrollTo({top:returnScrollTop(marker,target.getBoundingClientRect().top,window.scrollY,Boolean(anchor)),behavior:"auto"});
      clearPostReturn(window.history,marker);
    });
    return ()=>window.cancelAnimationFrame(frame);
  }, [accountId,post.id,post.boostedBy,post.hidden,post.removed]);

  function rememberThreadReturn(event:MouseEvent<HTMLAnchorElement>,kind:PostReturn["kind"]) {
    if (!accountId || event.defaultPrevented || event.button!==0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || !cardRef.current || post.hidden || post.removed) return;
    recordPostReturn(window.history,{
      accountId,postId:post.id,boostedBy:post.boostedBy??null,
      location:window.location.pathname+window.location.search,kind,createdAt:Date.now(),feedTab:returnFeedTab,
      linkTop:event.currentTarget.getBoundingClientRect().top,cardTop:cardRef.current.getBoundingClientRect().top,
    });
  }

  const setDraftState = useCallback((state: { dirty: boolean; busy: boolean }) => {
    draft.current = state;
    setComposerBusy(state.busy);
  }, []);

  const rememberDraft = useCallback((state: { dirty: boolean; busy: boolean }) => {
    // A closing composer may still have a queued effect from its busy render.
    // The closed editor must never re-lock the post's actions.
    if (acceptsDraftUpdates.current) setDraftState(state);
  }, [setDraftState]);

  function startCompose(mode: "reply" | "quote") {
    if (!canComposeInline || draft.current.busy) return;
    if (composeMode === mode) {
      composeSection.current?.querySelector("textarea")?.focus({ preventScroll: true });
      return;
    }
    if (composeMode && draft.current.dirty &&
        !window.confirm("Discard this draft before switching?")) return;
    setDraftState({ dirty: false, busy: false });
    acceptsDraftUpdates.current = true;
    setComposeStatus("");
    setQuoteLink(null);
    setFocusComposer(true);
    setComposeMode(mode);
  }

  function closeComposer() {
    const button = composeMode === "quote" ? menuButton : replyButton;
    acceptsDraftUpdates.current = false;
    setDraftState({ dirty: false, busy: false });
    setComposeMode(null);
    setFocusComposer(false);
    window.requestAnimationFrame(() => {
      button.current?.focus({preventScroll:true});
      if(composeMode==="quote")revealControl(button.current);
    });
  }

  function posted(result: Post) {
    if (composeMode === "quote") {
      onQuotePosted?.(result);
      closeComposer();
      setQuoteLink(result.id);
      setComposeStatus("Quote posted.");
    } else if (result.replyToId === post.id) {
      onReplyPosted?.(result);
      if (!onReplyPosted) onChange?.(addReplyCount(post, post.id));
      closeComposer();
      setComposeStatus("Reply posted.");
    }
  }

  async function deletePost() {
    if (!canDelete || editing || editLock.current || repairLock.current || draft.current.busy || deleteLock.current || !window.confirm("Delete this post? It will no longer be visible to other members.")) return;
    deleteLock.current = true;
    setDeleting(true);
    setDeleteError("");
    try {
      await api<{ ok: boolean }>(`/api/posts/${encodeURIComponent(post.id)}`, { method: "DELETE" });
      onChange?.({ ...post, removed: true, body: "", mediaId: null, photoIds: [], mediaKind: null, giphyId: null,communityGif:null,communityMeme:null,
        quote: null, contextNote: null, canSuggestNote: false, piiFlags: [] });
    } catch (err) {
      deleteLock.current = false;
      setDeleteError((err as Error).message);
      setDeleting(false);
    }
  }

  async function react(action: "reaction" | "boost" | "bookmark", reaction?: Reaction | null) {
    const result = await api<{ post: Post }>(`/api/posts/${post.id}/react`, {
      method: "POST",
      body: JSON.stringify({ action, reaction }),
    });
    if (!deleteLock.current && result.post) onChange?.(result.post);
  }

  async function submitReport() {
    await api("/api/reports", {
      method: "POST",
      body: JSON.stringify({ targetType: "post", postId: post.id, category, details: category === CHILD_SAFETY_REPORT_CATEGORY ? "" : details }),
    });
    setReporting(false);
    setMessage("Report sent. You can follow its status in Safety Center.");
    returnToMore();
  }

  if (post.removed) {
    return <article className="panel muted" role="status">This post was removed.</article>;
  }

  return (
    <article className={`post ${styles.card}${canNavigate?" "+styles.tappable:""}`} ref={cardRef} onPointerDownCapture={()=>{skipCardClick.current=false;}} onClick={openCard}>
      <Avatar
        name={post.author.displayName}
        color={post.author.avatarColor}
        src={post.author.avatarUrl}
      />
      <div className="post-content">
        {post.boostedBy ? <div className="small muted">Boosted by @{post.boostedBy}</div> : null}
        <div className="spread" ref={header}>
          <div className={styles.identity} data-campfire-post={trackCampfire ? post.id : undefined}>
            <div className="post-author-line">
              <Link href={`/u/${post.author.handle}`}>
                <h2>{post.author.displayName} <FounderBadge earned={post.author.founderBadge} /></h2>
              </Link>
              <Link href={`/p/${post.id}`} className={`small muted ${styles.timestamp}`} ref={postAnchor}
                onClick={event=>rememberThreadReturn(event,"post")} aria-label="Open post thread" title={post.createdAt}>
                <time dateTime={post.createdAt}>{timeAgo(post.createdAt)}</time>
              </Link>
              {authorAction}
            </div>
            <div className={`small muted ${styles.byline}`}>
              <span>@{post.author.handle}</span>
              {post.province ? <span>· {post.province}</span> : null}
              {post.editedAt ? <span>· Edited</span> : null}
            </div>
          </div>
          <div className={styles.menuRoot} ref={menuRegion} data-post-interactive
            onKeyDown={menuKeys} onBlur={event=>{if(event.relatedTarget&&!event.currentTarget.contains(event.relatedTarget))dismissMenu();}}>
            <button type="button" className={styles.menuTrigger} ref={menuButton}
              aria-label="More post actions" aria-expanded={menuOpen} aria-controls={menuId}
              onClick={()=>setMenuOpen(open=>!open)}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false">
                <circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>
              </svg>
            </button>
            <div id={menuId} ref={menuItems} className={styles.menu} role="group" aria-label="More post actions" hidden={!menuOpen}>
              {canComposeInline?<button type="button" aria-label="Quote" aria-expanded={composeMode==="quote"}
                aria-controls={composeMode==="quote"?composeId:undefined} disabled={composerBusy}
                onClick={()=>{dismissMenu(true);startCompose("quote");}}><PostActionIcon name="quote"/> Quote</button>:null}
              {me&&canNavigate?<button type="button" onClick={()=>{dismissMenu(true);void copyPostLink();}}>Copy Link</button>:null}
              <button type="button" aria-label="Report" aria-expanded={reporting} aria-controls={reporting?reportId:undefined}
                onClick={()=>{dismissMenu(true);setReporting(v=>!v);}}><PostActionIcon name="report"/> Report</button>
              {post.canSuggestNote&&canNavigate&&!noteSent?<button type="button" aria-label="Suggest a Context Note"
                aria-expanded={noteOpen} aria-controls={noteOpen?noteId:undefined}
                onClick={()=>{dismissMenu(true);setNoteOpen(v=>!v);}}>Suggest a Context Note</button>:null}
              {canEdit&&!editing?<button type="button" disabled={composerBusy}
                onClick={()=>{dismissMenu(true);openEditor();}}>Edit post</button>:null}
              {canDelete?<button type="button" className={styles.deleteAction} disabled={deleting||composerBusy||editing}
                onClick={()=>{dismissMenu(true);void deletePost();}}>{deleting?"Deleting…":"Delete post"}</button>:null}
            </div>
          </div>
        </div>
        {post.cabinId && post.cabinName && !post.hidden ? <Link href={`/cabins/${encodeURIComponent(post.cabinId)}`} className="badge">🛖 {post.cabinName}</Link> : null}
        {editing ? <section className="stack" data-post-interactive aria-label="Edit post">
          <label className="stack">Edit post text
            <textarea className="field" autoFocus maxLength={2000} value={editBody} disabled={editSaving || !canEdit}
              onChange={e => {setEditBody(e.target.value);setConfirmEditPii(false);setEditError("");}} />
          </label>
          <p className="small muted">{editBody.length}/2000 · Attachments stay the same.</p>
          {protectPublicLinks(editBody).blocked?<p className="small muted" role="alert">{PUBLIC_LINK_WARNING}</p>:null}
          {!canEdit ? <p role="status" className="small muted">The five-minute editing window has closed.</p> : null}
          {editError ? <p role="alert" className="small error">{editError}</p> : null}
          <div className="row">
            <button type="button" className="primary" disabled={!canEdit || editSaving || editBody.length>2000 || protectPublicLinks(editBody).blocked} onClick={() => void saveEdit()}>{editSaving ? "Saving…" : confirmEditPii ? "Confirm and save" : "Save changes"}</button>
            <button type="button" className="ghost" disabled={editSaving} onClick={() => {setEditing(false);returnToMore();}}>Cancel</button>
          </div>
        </section> : <p><RichText text={publicLinkText(post.body)} /></p>}
        {canRepair ? <section className="small" data-post-interactive aria-label="Repair hidden link">
          {repairPreview ? <>
            <p>Verified public address: <span style={{overflowWrap:"anywhere"}}>{repairPreview.url}</span></p>
            <p>Confirm to replace only this hidden link. Your post, original date, likes and replies stay intact.</p>
            <button type="button" className="primary" disabled={repairBusy} onClick={()=>void confirmRepair()}>Confirm link repair</button>{" "}
            <button type="button" className="ghost" disabled={repairBusy} onClick={()=>setRepairPreview(null)}>Cancel repair</button>
          </> : <>
            <p>Only you can repair your hidden sharing link. If you choose to check it, Giv’er sends one shortened URL to its provider to verify a public address (not your Giv’er credentials or post text). The original creator or information inside the media may still be visible.</p>
            <button type="button" className="ghost" disabled={repairBusy||composerBusy} onClick={()=>void startRepair()}>{repairBusy?"Checking public link…":"Repair hidden link privately"}</button>
          </>}
          {repairError?<p className="error" role="alert">{repairError}</p>:null}
        </section>:null}
        {me && !editing && !post.hidden && !post.removed ? <SocialVideoCard text={post.body} memberId={me.id} /> : null}
        {post.piiFlags.length > 0 ? <span className="badge warn">Personal-info safeguard flagged this post</span> : null}
        {post.hidden ? <span className="badge warn">Hidden by moderation</span> : null}
        {!post.hidden&&!post.removed&&post.communityGif?<CommunityGifAttachment key={post.communityGif.id} gif={post.communityGif} postId={post.id}/>:null}
        {!post.hidden&&!post.removed&&post.communityMeme?<CommunityGifAttachment key={post.communityMeme.id} gif={post.communityMeme} postId={post.id}/>:null}
        {post.giphyId ? <GiphyMedia key={post.giphyId} id={post.giphyId} /> : null}
        {post.mediaReviewStatus === "pending" && !post.removed ? <p className="small muted">Attachment awaiting safety review. Only the uploader and reviewers can see it.</p> : null}
        {post.mediaReviewStatus === "rejected" && !post.removed ? <p className="small muted">Attachment not approved for sharing.</p> : null}
        {!post.hidden&&!post.removed&&post.photoIds?.length ? <PostPhotoGrid key={(me?.id??"")+":"+post.photoIds.join(",")} ids={post.photoIds} /> : post.mediaId ? (
          <div className="media">
            <PostAttachment id={post.mediaId} kind={post.mediaKind} />
            {post.metadataStripped ? <div className="small muted" style={{ padding: "6px 10px" }}>Metadata stripped</div> : null}
          </div>
        ) : null}
        {post.quote ? (
          post.quote.unavailable || post.quote.removed || post.quote.hidden ? (
            <div className="quote quote-source" aria-label="Quoted post">
              <div>Quoted post unavailable.</div>
            </div>
          ) : (
            <section className="quote quote-source" aria-label="Quoted post">
              <div className="quote-source-header">
                <Link href={`/u/${encodeURIComponent(post.quote.authorHandle)}`} className="row quote-author"
                  aria-label={`View @${post.quote.authorHandle} profile`}>
                  <Avatar
                    name={post.quote.authorName || post.quote.authorHandle}
                    color={post.quote.authorAvatarColor || "#3d4a5c"}
                    src={post.quote.authorAvatarUrl}
                    size={28}
                  />
                  <div className="small muted">
                    {post.quote.authorName} <FounderBadge earned={post.quote.authorFounderBadge} /> @{post.quote.authorHandle}
                  </div>
                </Link>
                <Link href={`/p/${encodeURIComponent(post.quote.id)}`} className="ghost quote-open" prefetch={false}
                  ref={originalAnchor} onClick={event=>rememberThreadReturn(event,"quote")}
                  aria-label={`Open original post by @${post.quote.authorHandle}`}>
                  Open original <span aria-hidden="true">›</span>
                </Link>
              </div>
              {post.quote.cabinId && post.quote.cabinName ? <Link href={`/cabins/${encodeURIComponent(post.quote.cabinId)}`} className="badge">🛖 {post.quote.cabinName}</Link> : null}
              <div className="quote-body"><RichText text={publicLinkText(post.quote.body)} /></div>
              {!post.quote.hidden&&!post.quote.removed&&!post.quote.unavailable&&post.quote.communityGif?<CommunityGifAttachment key={post.quote.communityGif.id} gif={post.quote.communityGif} postId={post.quote.id}/>:null}
              {!post.quote.hidden&&!post.quote.removed&&!post.quote.unavailable&&post.quote.communityMeme?<CommunityGifAttachment key={post.quote.communityMeme.id} gif={post.quote.communityMeme} postId={post.quote.id}/>:null}
              {post.quote.giphyId ? <GiphyMedia key={post.quote.giphyId} id={post.quote.giphyId} /> : null}
              {post.quote.mediaReviewStatus === "pending" ? <p className="small muted">Quoted attachment awaiting safety review.</p> : null}
              {post.quote.mediaReviewStatus === "rejected" ? <p className="small muted">Quoted attachment not approved for sharing.</p> : null}
              {post.quote.photoIds?.length ? <PostPhotoGrid key={(me?.id??"")+":"+post.quote.photoIds.join(",")} ids={post.quote.photoIds} quoted /> : post.quote.mediaId ? (
                <div className="media">
                  <PostAttachment id={post.quote.mediaId} kind={post.quote.mediaKind} quoted />
                </div>
              ) : null}
            </section>
          )
        ) : null}
        {post.contextNote && !post.hidden && !post.removed ? <ContextNoteCard note={post.contextNote} /> : null}
      </div>
      <div className="post-action-controls">
        <div className="actions" role="group" aria-label="Post actions">
          <div className={`post-action-primary ${styles.actionRow}`} role="group" aria-label="Interact with this post">
            {canComposeInline ? <button type="button" ref={replyButton} aria-expanded={composeMode === "reply"} disabled={composerBusy}
              aria-label={`Reply ${post.replyCount}`} aria-controls={composeMode === "reply" ? composeId : undefined} onClick={() => startCompose("reply")}>
              <PostActionIcon name="reply" /> <span className={styles.actionLabel}>Reply</span> <span>{post.replyCount}</span>
            </button> : null}
            <button type="button" className={post.boosted ? "on" : ""} aria-pressed={post.boosted}
              aria-label={`Repost ${post.boostCount}`} onClick={() => react("boost")}>
              <PostActionIcon name="boost" /> <span className={styles.actionLabel}>Repost</span> <span>{post.boostCount}</span>
            </button>
            {!post.removed ? <ReactionButton
                current={post.reaction} total={post.likeCount} counts={post.reactionCounts}
                onReact={(reaction) => react("reaction", reaction)} compact
              /> : null}
            <button type="button" className={post.bookmarked ? "on" : ""} aria-pressed={post.bookmarked}
              aria-label="Bookmark" onClick={() => react("bookmark")}>
              <PostActionIcon name="bookmark" /> <span className={styles.actionLabel}>Bookmark</span>
            </button>
            {!post.removed && !post.hidden ? <span className="small muted post-view-count" title="One view per signed-in account, excluding the author">
              {count.toLocaleString()} {count === 1 ? "view" : "views"}
            </span> : null}
          </div>
        </div>
        {post.canSuggestNote&&canNavigate?<ContextNoteSuggestionForm key={`${accountId}:${post.id}`} postId={post.id} id={noteId} expanded={noteOpen}
          onClose={()=>{setNoteOpen(false);returnToMore();}} onSent={()=>{setNoteOpen(false);setNoteSent(true);returnToMore();}}/>:null}
        {reporting ? (
          <div id={reportId} ref={reportForm} className="stack post-report-form" style={{ marginTop: 6 }} role="group" aria-label="Report post">
            <select className="field" aria-label="Report category" value={category} onChange={(e) => setCategory(e.target.value)}>
              {REPORT_CATEGORIES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            {post.communityGif?<p className="small muted">If your concern is the reusable GIF itself, use “Report this GIF” beside the GIF so the exact shared asset can be reviewed.</p>:null}
            {post.communityMeme?<p className="small muted">If your concern is the reusable meme itself, use “Report this Meme” beside the meme so the exact shared asset can be reviewed.</p>:null}
            {category === CHILD_SAFETY_REPORT_CATEGORY ? <p className="small muted">{CHILD_SAFETY_REPORT_WARNING}</p> : <textarea className="field" value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Optional details" />}
            <button className="primary" onClick={submitReport}>
              Submit report
            </button>
          </div>
        ) : null}
        {deleteError ? <p className="small error" role="alert">{deleteError}</p> : null}
        {copyLinkError ? <p className="small error" role="alert">{copyLinkError}</p> : null}
        {message ? <p className="small ok" role="status">{message}</p> : null}
        {composeStatus ? <p className="small ok" role="status">{composeStatus}{quoteLink ? <> <Link href={`/p/${quoteLink}`}>Open your quote</Link></> : null}</p> : null}
      </div>
      {composeMode && canComposeInline && me ? (
        <section id={composeId} ref={composeSection} className="inline-reply"
          aria-label={`${composeMode === "reply" ? "Reply to" : "Quote"} @${post.author.handle}`}>
          {composeMode === "reply" ? <>
            <p className="small inline-reply-to">Replying to <b>@{post.author.handle}</b></p>
            {post.replyControl !== "everyone" ? <p className="small muted inline-reply-hint">The author limits who can reply.</p> : null}
          </> : null}
          <Composer key={`${me.id}:${post.id}:${composeMode}`}
            replyToId={composeMode === "reply" ? post.id : undefined}
            quote={composeMode === "quote" ? post : undefined}
            defaultReplyControl={me.replyPolicy}
            focusOnMount={focusComposer} onDraftStateChange={rememberDraft}
            onCancel={closeComposer} onPosted={posted} />
        </section>
      ) : null}
    </article>
  );
}

function PostPhotoGrid({ids,quoted}:{ids:string[];quoted?:boolean}) {
  const visible=orderedGalleryIds(ids);
  if(visible.length>1)return <PostPhotoGallery ids={visible} quoted={quoted}/>;
  if(visible.length===1)return <div className="media"><PostAttachment id={visible[0]} kind="image" quoted={quoted}/></div>;
  return null;
}

export function PostAttachment({ id, kind, quoted, reportId }: { id: string; kind?: string | null; quoted?: boolean; reportId?: string }) {
  const src = `/api/media/${encodeURIComponent(id)}${reportId ? "?report=" + encodeURIComponent(reportId) : ""}`;
  return kind === "video"
    ? <video className="post-video" src={src} controls playsInline preload="none" aria-label={quoted ? "Quoted post video" : "Post video"} />
    : <PostPhoto key={id} src={src} quoted={quoted} />;
}
