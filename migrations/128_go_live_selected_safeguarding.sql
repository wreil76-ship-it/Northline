-- Live audio/video is never recorded. Only an exact existing quarantined text
-- message may be selected under the existing documented lawful hold process.
alter table go_live_chat_messages alter column author_id drop not null;
alter table go_live_chat_messages add constraint go_live_chat_author_or_quarantine check(author_id is not null or safety_quarantined);
alter table child_safety_holds drop constraint child_safety_holds_target_type_check;
alter table child_safety_holds add constraint child_safety_holds_target_type_check check(target_type in ('post','profile','message','community_gif','podcast_episode','go_live_message','go_live_publisher'));
alter table child_safety_holds add column live_message_id uuid references go_live_chat_messages(id) on delete restrict;
alter table child_safety_holds add constraint child_safety_live_message_active check(live_message_id is null or (state='active' and target_type='go_live_message'));
create unique index child_safety_active_live_message on child_safety_holds(live_message_id) where live_message_id is not null;
