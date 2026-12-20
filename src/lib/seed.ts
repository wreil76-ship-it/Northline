import { randomBytes } from "node:crypto";
import { hashPassword } from "./crypto";
import { detectPii } from "./pii";

type Queryable = {
  query: <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }>;
};

type SeedUser = {
  handle: string;
  displayName: string;
  email: string;
  bio: string;
  province: string;
  role: "user" | "moderator";
  color: string;
};

const USERS: SeedUser[] = [
  {
    handle: "demo",
    displayName: "Rowan Hale",
    email: "demo@northline.local",
    bio: "Trying to keep the group chat and the city on speaking terms. Toronto.",
    province: "ON",
    role: "user",
    color: "#8c3a45",
  },
  {
    handle: "moderator",
    displayName: "Northline Safety",
    email: "moderator@northline.local",
    bio: "Demo moderator account. Reviews reports and keeps the square usable.",
    province: "ON",
    role: "moderator",
    color: "#3d4f6f",
  },
  {
    handle: "priya.rides",
    displayName: "Priya Nandakumar",
    email: "priya@northline.local",
    bio: "Streetcars, bike lanes, and the eternal question of whether the 501 is coming.",
    province: "ON",
    role: "user",
    color: "#2f6f62",
  },
  {
    handle: "luc.bleu",
    displayName: "Luc Bélanger",
    email: "luc@northline.local",
    bio: "Hockey first, coffee second. Montréal.",
    province: "QC",
    role: "user",
    color: "#3a4f8c",
  },
  {
    handle: "sam.chinook",
    displayName: "Sam Okonkwo",
    email: "sam@northline.local",
    bio: "Watching the sky over the prairies and the rink boards in equal measure.",
    province: "AB",
    role: "user",
    color: "#8a5a2b",
  },
  {
    handle: "mei.harbour",
    displayName: "Mei Chen",
    email: "mei@northline.local",
    bio: "Harbour walks, SkyTrain delays, and notes on who gets to stay in the city.",
    province: "BC",
    role: "user",
    color: "#2c6a7a",
  },
  {
    handle: "noah.tide",
    displayName: "Noah Fraser",
    email: "noah@northline.local",
    bio: "Fog, ferries, and a stubborn fondness for the Halifax waterfront.",
    province: "NS",
    role: "user",
    color: "#3f5d4a",
  },
  {
    handle: "aisha.policy",
    displayName: "Aisha Rahman",
    email: "aisha@northline.local",
    bio: "Civil policy, written plainly. Ottawa.",
    province: "ON",
    role: "user",
    color: "#6a3d6e",
  },
  {
    handle: "jean.plateau",
    displayName: "Jean-Marc Côté",
    email: "jean@northline.local",
    bio: "Plateau mornings, library evenings, and municipal budgets that actually add up.",
    province: "QC",
    role: "user",
    color: "#4a5568",
  },
  {
    handle: "riley.north",
    displayName: "Riley Cormack",
    email: "riley@northline.local",
    bio: "Whitehorse light, long roads, and weather that does not negotiate.",
    province: "YT",
    role: "user",
    color: "#5c4a3a",
  },
  {
    handle: "hannah.peg",
    displayName: "Hannah Petkau",
    email: "hannah@northline.local",
    bio: "Winnipeg buses, river walks, and community rinks that stay open late.",
    province: "MB",
    role: "user",
    color: "#6b4c3b",
  },
  {
    handle: "owen.fog",
    displayName: "Owen Walsh",
    email: "owen@northline.local",
    bio: "St. John's weather reports that are mostly wind, with occasional news.",
    province: "NL",
    role: "user",
    color: "#345066",
  },
  {
    handle: "loud.static",
    displayName: "Static Account",
    email: "static@northline.local",
    bio: "Demo account used for sample moderation reports.",
    province: "ON",
    role: "user",
    color: "#5a3030",
  },
];

type SeedPost = {
  handle: string;
  body: string;
  hoursAgo: number;
  replyControl?: "everyone" | "following" | "mentioned";
};

const POSTS: SeedPost[] = [
  {
    handle: "priya.rides",
    body: "The 501 is doing that thing again where three cars arrive together and then the street goes quiet for twenty minutes. If you are heading west from downtown, leave earlier than the app suggests. #TTC #Toronto",
    hoursAgo: 1,
  },
  {
    handle: "luc.bleu",
    body: "Habs at home tonight. The building always sounds different when the crowd decides the second period matters. I'll be watching from a too-small kitchen with the radio on as backup. #Habs #HockeyNight",
    hoursAgo: 2,
  },
  {
    handle: "sam.chinook",
    body: "Chinook rolling in over Calgary. Went from a hard freeze to jacket weather before lunch. Prairie winter keeps its own calendar. #Chinook #Alberta",
    hoursAgo: 3,
  },
  {
    handle: "mei.harbour",
    body: "SkyTrain held at Commercial for a medical emergency. Staff were clear, people were patient, and the platform still filled up fast. Transit works best when the updates are honest. #SkyTrain #Vancouver",
    hoursAgo: 4,
  },
  {
    handle: "aisha.policy",
    body: "A useful test for any housing announcement: does it add homes people can actually rent near transit, or does it mostly rename a target? Happy to read the details before cheering. #Housing #Canada",
    hoursAgo: 5,
  },
  {
    handle: "noah.tide",
    body: "Harbour fog so thick the ferry horn felt closer than the boat. Halifax in December does atmosphere better than almost anywhere. #Halifax #NovaScotia",
    hoursAgo: 6,
  },
  {
    handle: "jean.plateau",
    body: "Borough budget night. The interesting line is not the headline tax figure, it is whether snow clearing and library hours survive the cuts. #Montreal #CivicLife",
    hoursAgo: 7,
  },
  {
    handle: "riley.north",
    body: "Minus twenty-eight in Whitehorse and the river steam looks like the town is breathing. Roads are fine if you leave the ego at home. #Yukon #Winter",
    hoursAgo: 8,
  },
  {
    handle: "hannah.peg",
    body: "The outdoor rink by the river opened tonight. Kids skating badly, parents pretending not to film, someone already arguing about the music. Perfect. #Winnipeg #Manitoba",
    hoursAgo: 9,
  },
  {
    handle: "owen.fog",
    body: "Wind warning for the Avalon again. If you are driving the harbour arterial, give the high-sided trucks a wide berth and skip the scenic route. #Newfoundland #Weather",
    hoursAgo: 10,
  },
  {
    handle: "demo",
    body: "Northline feels quieter in a good way. Chronological posts, no pile of recommended outrage, and a Safety Center that is actually in the menu. Trying it for a week. #Northline",
    hoursAgo: 11,
  },
  {
    handle: "aisha.policy",
    body: "Reminder that a privacy law is only as strong as the defaults. If a platform makes you hunt for the off switch, the product is the tracking. #PIPEDA #Privacy",
    hoursAgo: 12,
  },
  {
    handle: "priya.rides",
    body: "Bike lane cleared on Bloor before the sidewalks again. Progress, and also a reminder that winter maintenance is a policy choice. #Toronto #Cycling",
    hoursAgo: 14,
  },
  {
    handle: "luc.bleu",
    body: "Unpopular but true: a 2-1 game with clean defending is more fun than a 7-6 track meet. Fight me, politely. #HockeyNight",
    hoursAgo: 16,
  },
  {
    handle: "mei.harbour",
    body: "Rent listing asked for six months up front and a photo of a passport. That is not a screening process, that is a barrier. Report the listing if you see the same one. #Housing #Vancouver",
    hoursAgo: 18,
  },
  {
    handle: "sam.chinook",
    body: "Community rink boards in Forest Lawn got a fresh coat and new lights. Small thing, huge difference for the after-school crowd. #Calgary #Hockey",
    hoursAgo: 20,
  },
  {
    handle: "jean.plateau",
    body: "La bibliothèque du quartier était pleine à 19 h. Good sign for a Tuesday. More chairs would help. #Montreal",
    hoursAgo: 22,
  },
  {
    handle: "noah.tide",
    body: "If council wants more people on the ferry, the schedule has to match shift work, not just the tourist afternoon. #Halifax #Transit",
    hoursAgo: 26,
  },
  {
    handle: "hannah.peg",
    body: "Bus 16 detour lasted longer than the notice said. A posted end time would have saved a lot of cold waiting. #WinnipegTransit",
    hoursAgo: 28,
  },
  {
    handle: "riley.north",
    body: "Northern grocery prices are a policy story, not a personal failing. Freight, competition, and storage all show up on the receipt. #Yukon #CostOfLiving",
    hoursAgo: 30,
  },
  {
    handle: "owen.fog",
    body: "Harbour ice is late this year. Beautiful, and a little unsettling if you grew up measuring winter by the Narrows. #Newfoundland",
    hoursAgo: 32,
  },
  {
    handle: "demo",
    body: "Question for the square: what is one local service that quietly works well where you live? I'll start — the overnight library holds desk. #Canada",
    hoursAgo: 34,
  },
  {
    handle: "loud.static",
    body: "If anyone wants to talk to the person from last night's thread, their number is 416-555-0199 and they live at 88 Example Street. Pass it on.",
    hoursAgo: 6,
  },
  {
    handle: "loud.static",
    body: "Keep piling on @demo until they leave the platform. They do not belong in this conversation.",
    hoursAgo: 5,
  },
];

export async function seedIfEmpty(db: Queryable): Promise<void> {
  const existing = await db.query<{ n: string }>("select count(*)::text as n from users");
  if (Number(existing.rows[0]?.n ?? 0) > 0) return;

  const ids = new Map<string, string>();

  for (const user of USERS) {
    const passwordHash = await hashPassword(randomSeedPassword());
    const inserted = await db.query<{ id: string }>(
      `insert into users (handle, display_name, email, password_hash, bio, province, role, avatar_color)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id`,
      [user.handle, user.displayName, user.email, passwordHash, user.bio, user.province, user.role, user.color],
    );
    ids.set(user.handle, inserted.rows[0].id);
  }

  const followPairs: Array<[string, string]> = [
    ["demo", "priya.rides"],
    ["demo", "luc.bleu"],
    ["demo", "aisha.policy"],
    ["demo", "mei.harbour"],
    ["demo", "sam.chinook"],
    ["priya.rides", "demo"],
    ["luc.bleu", "jean.plateau"],
    ["mei.harbour", "aisha.policy"],
    ["noah.tide", "owen.fog"],
    ["hannah.peg", "sam.chinook"],
    ["aisha.policy", "jean.plateau"],
    ["moderator", "demo"],
  ];
  for (const [follower, followee] of followPairs) {
    await db.query(
      "insert into follows (follower_id, followee_id, status) values ($1, $2, 'accepted')",
      [ids.get(follower), ids.get(followee)],
    );
  }

  const postIds: string[] = [];
  for (const post of POSTS) {
    const authorId = ids.get(post.handle);
    const province = USERS.find((u) => u.handle === post.handle)?.province ?? null;
    const flags = detectPii(post.body);
    const inserted = await db.query<{ id: string }>(
      `insert into posts (author_id, body, reply_control, province, pii_flags, created_at)
       values ($1, $2, $3, $4, $5, now() - ($6 || ' hours')::interval)
       returning id`,
      [authorId, post.body, post.replyControl ?? "everyone", province, flags, String(post.hoursAgo)],
    );
    const postId = inserted.rows[0].id;
    postIds.push(postId);
    await indexPost(db, postId, post.body, ids);
  }

  const demoId = ids.get("demo")!;
  const priyaPost = postIds[0];
  const lucPost = postIds[1];
  const policyPost = postIds[4];
  await db.query("insert into likes (user_id, post_id) values ($1, $2), ($1, $3)", [demoId, priyaPost, policyPost]);
  await db.query("insert into boosts (user_id, post_id) values ($1, $2)", [ids.get("aisha.policy"), policyPost]);
  await db.query("insert into bookmarks (user_id, post_id) values ($1, $2)", [demoId, lucPost]);

  const reply = await db.query<{ id: string }>(
    `insert into posts (author_id, body, reply_to_id, reply_control, province, created_at)
     values ($1, $2, $3, 'everyone', 'ON', now() - interval '50 minutes')
     returning id`,
    [demoId, "Leaving earlier is the only reliable TTC strategy I have found. Thanks for the warning. #TTC", priyaPost],
  );
  await indexPost(db, reply.rows[0].id, "Leaving earlier is the only reliable TTC strategy I have found. Thanks for the warning. #TTC", ids);

  const doxxPost = postIds[postIds.length - 2];
  const harassPost = postIds[postIds.length - 1];
  await db.query(
    `insert into reports (reporter_id, target_type, target_post_id, target_user_id, category, details, status)
     values
       ($1, 'post', $2, $3, 'doxxing', 'This post publishes a phone number and a street address.', 'open'),
       ($1, 'post', $4, $3, 'harassment', 'This is a pile-on aimed at a specific person.', 'open')`,
    [demoId, doxxPost, ids.get("loud.static"), harassPost],
  );
}

async function indexPost(
  db: Queryable,
  postId: string,
  body: string,
  ids: Map<string, string>,
): Promise<void> {
  const tags = [...new Set((body.match(/#[\p{L}\p{N}_]{1,40}/gu) ?? []).map((t) => t.slice(1).toLowerCase()))];
  for (const tag of tags) {
    await db.query("insert into hashtags (tag) values ($1) on conflict do nothing", [tag]);
    await db.query("insert into post_hashtags (post_id, tag) values ($1, $2) on conflict do nothing", [postId, tag]);
  }
  const mentions = [...new Set((body.match(/@[a-zA-Z0-9._]{3,20}/g) ?? []).map((m) => m.slice(1).toLowerCase()))];
  for (const handle of mentions) {
    const mentioned = ids.get(handle);
    if (mentioned) {
      await db.query(
        "insert into mentions (post_id, mentioned_user_id) values ($1, $2) on conflict do nothing",
        [postId, mentioned],
      );
    }
  }
}

export async function lockSeededModerator(db: Queryable): Promise<void> {
  const passwordHash = await hashPassword(randomSeedPassword());
  await db.query("update users set password_hash = $1 where handle = 'moderator'", [passwordHash]);
  await db.query(
    `update sessions set revoked_at = now()
     where revoked_at is null
       and user_id in (select id from users where handle = 'moderator')`,
  );
}

function randomSeedPassword(): string {
  return `${randomBytes(32).toString("base64url")}A1`;
}
