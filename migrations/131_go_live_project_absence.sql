-- Old exact-only observation windows cannot establish dedicated-project closure.
alter table go_live_room_control add column stop_last_absence_at timestamptz;
alter table go_live_room_control add column stop_delete_attempt_at timestamptz;
update go_live_room_control set stop_first_absence_at=null,sentinel_close_ack_at=null
 where phase<>'closed';

-- Defense in depth: an opaque issued roster may not be erased without a
-- durable dual-scope observation interval. Existing closed rows are untouched.
create function go_live_require_stable_project_absence() returns trigger language plpgsql as $$
begin
 if NEW.phase='closed' and OLD.phase<>'closed' and
    (NEW.stop_first_absence_at is null or NEW.stop_last_absence_at is null
     or NEW.stop_last_absence_at < NEW.stop_first_absence_at + interval '15 seconds'
     or NEW.close_verified_at is null or NEW.close_verified_at < NEW.stop_last_absence_at
     or NEW.close_verified_at > NEW.stop_last_absence_at + interval '5 seconds') then
   raise exception 'Stable live project absence proof required';
 end if;
 return NEW;
end $$;
create trigger go_live_stable_project_closure before update on go_live_room_control
 for each row execute function go_live_require_stable_project_absence();
