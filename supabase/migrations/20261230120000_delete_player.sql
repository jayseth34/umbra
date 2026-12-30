-- Erases one player. Deleting the login also removes their profile, scores,
-- attempts, daily matches, room seat and feed, which all reference it.
-- Runs with the owner's rights because the server role can't delete logins directly.
create function g_delete_player(p_user uuid) returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform g_leave(p_user);
  update matches set seats = array_replace(seats, p_user, null) where p_user = any (seats);
  delete from auth.users where id = p_user;
  return found;
end $$;

revoke all on function g_delete_player(uuid) from public, anon, authenticated;
grant execute on function g_delete_player(uuid) to service_role;
