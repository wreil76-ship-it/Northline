-- Add a victim-respecting discussion Cabin without altering existing Cabins or memberships.
insert into cabins (id,name,description,icon,sort_order) values
 ('true-crime','True Crime','Discuss publicly documented cases using reliable sources. Respect victims and families. No doxxing, graphic content, glorification, vigilantism or speculative suspect naming.','🔎',9)
on conflict (id) do nothing;
