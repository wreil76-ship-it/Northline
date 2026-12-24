-- Add the Cinema discussion Cabin without altering existing Cabins or memberships.
insert into cabins (id,name,description,icon,sort_order) values
 ('cinema','Cinema','Movies, TV shows, reviews, recommendations and everything cinema. Be mindful of spoilers.','🎬',7)
on conflict (id) do nothing;
