-- Keeps chat messages in the order they were sent.
alter table ai_messages add column if not exists position int;
create index if not exists ai_messages_order_idx on ai_messages(conversation_id, position);
