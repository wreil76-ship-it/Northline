import { sql, sqlOne } from "./db";

export type Cabin = { id: string; name: string; description: string; icon: string; joined: boolean };

export function isCabinId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 48;
}

const projection = `c.id, c.name, c.description, c.icon,
   exists(select 1 from cabin_members cm where cm.cabin_id=c.id and cm.user_id=$1) as joined`;

export async function listCabins(viewerId: string): Promise<Cabin[]> {
  return sql<Cabin>(`select ${projection} from cabins c order by joined desc,c.sort_order,c.id`, [viewerId]);
}

export async function getCabin(viewerId: string, id: string): Promise<Cabin | null> {
  if (!isCabinId(id)) return null;
  return sqlOne<Cabin>(`select ${projection} from cabins c where c.id=$2`, [viewerId,id]);
}

export async function setCabinMembership(viewerId: string, id: string, joined: boolean): Promise<void> {
  if (joined) {
    await sql("insert into cabin_members(cabin_id,user_id) values($1,$2) on conflict do nothing", [id,viewerId]);
  } else {
    await sql("delete from cabin_members where cabin_id=$1 and user_id=$2", [id,viewerId]);
  }
}
