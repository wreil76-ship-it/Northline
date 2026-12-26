-- Add the Books discussion Cabin without altering existing Cabins or memberships.
insert into cabins (id,name,description,icon,sort_order) values
 ('books','Books','Books, reading recommendations, reviews, writing and Canadian authors. Be mindful of spoilers.','📚',8)
on conflict (id) do nothing;
