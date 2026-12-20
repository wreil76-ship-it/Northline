type Queryable = {
  query: <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }>;
};

const SEEDED_EMAIL_SUFFIX = "@northline.local";

export async function purgeSeededDemoData(db: Queryable): Promise<void> {
  await db.query("delete from users where email like $1", [`%${SEEDED_EMAIL_SUFFIX}`]);
}
