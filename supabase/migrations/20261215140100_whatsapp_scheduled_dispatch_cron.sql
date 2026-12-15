-- Cron de 1 em 1 minuto para o despachante de mensagens agendadas.
-- Só chama a função quando há mensagem vencida. O segredo e a URL são
-- copiados do cron já existente das automações, para não ficarem no repositório.
do $$
declare
  existing text;
  secret text;
  base_url text;
begin
  select command into existing from cron.job where jobname = 'process-automation-sessions';
  secret := substring(existing from $r$'x-cron-secret'\s*,\s*'([^']+)'$r$);
  base_url := substring(existing from $r$url\s*:=\s*'([^']+)/process-automation-sessions'$r$);
  if secret is null or base_url is null then
    raise exception 'whatsapp_scheduled_dispatch_cron_source_missing';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'whatsapp-scheduled-dispatch';
  perform cron.schedule('whatsapp-scheduled-dispatch', '* * * * *', format(
    $c$do $g$ begin if exists (select 1 from public.whatsapp_scheduled_messages where (status = 'pending' and send_at <= now()) or (status = 'sending' and claimed_at < now() - interval '10 minutes')) then perform net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', %L), body := '{}'::jsonb); end if; end $g$;$c$,
    base_url || '/whatsapp-scheduled-dispatch', secret));
end $$;
