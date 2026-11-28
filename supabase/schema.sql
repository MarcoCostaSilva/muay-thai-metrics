-- =====================================================================
-- schema.sql  |  Muay Thai Metrics  (arquivo ÚNICO: banco + modo luta)
-- ---------------------------------------------------------------------
-- Como usar: no painel do Supabase, abra  SQL Editor > New query,
-- cole este arquivo inteiro e clique em Run.
--
-- Serve para os dois casos, e pode ser executado várias vezes sem erro:
--   • banco NOVO .......... cria tudo do zero;
--   • banco JÁ EXISTENTE .. acrescenta o que falta (modo luta) sem apagar dados.
--
-- Modelo de acesso: cada TREINADOR (usuário logado) só enxerga e altera os
-- atletas, sessões e golpes que ele mesmo criou (Row Level Security).
-- Os vídeos e os keypoints brutos NÃO são guardados: só as métricas.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Utilitário: atualiza updated_at automaticamente
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- 1. ATLETAS
-- ---------------------------------------------------------------------
create table if not exists public.athletes (
  id               uuid primary key default gen_random_uuid(),
  coach_id         uuid not null default auth.uid()
                     references auth.users (id) on delete cascade,

  name             text not null check (char_length(name) between 1 and 120),
  birth_date       date,
  sex              text not null check (sex in ('male', 'female')),  -- usado nas tabelas antropométricas
  height_m         numeric(4,2) not null check (height_m between 0.50 and 2.50),
  mass_kg          numeric(5,1) not null check (mass_kg between 30 and 200),
  stance           text not null default 'orthodox'
                     check (stance in ('orthodox', 'southpaw')),

  -- Consentimento (LGPD: dado pessoal/de saúde). Sem consentimento, não cadastra.
  consent_given    boolean not null default false,
  consent_at       timestamptz,
  consent_version  text,          -- versão do termo aceito (ex.: '2026-10-v1')

  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint consent_has_date check (consent_given = false or consent_at is not null)
);

create index if not exists athletes_coach_idx on public.athletes (coach_id);

drop trigger if exists athletes_updated_at on public.athletes;
create trigger athletes_updated_at
  before update on public.athletes
  for each row execute function public.set_updated_at();


-- ---------------------------------------------------------------------
-- 2. SESSÕES  (uma linha por vídeo analisado)
-- ---------------------------------------------------------------------
create table if not exists public.sessions (
  id                        uuid primary key default gen_random_uuid(),
  coach_id                  uuid not null default auth.uid()
                              references auth.users (id) on delete cascade,
  athlete_id                uuid not null
                              references public.athletes (id) on delete cascade,

  recorded_at               timestamptz not null default now(),
  training_type             text not null default 'bag'
                              check (training_type in ('bag', 'pads', 'shadow', 'sparring', 'fight')),
  notes                     text,

  -- Cópia dos dados do atleta NA DATA da sessão (peso muda; o índice de potência depende dele)
  mass_kg_snapshot          numeric(5,1) not null,
  height_m_snapshot         numeric(4,2) not null,
  stance                    text not null check (stance in ('orthodox', 'southpaw')),

  -- Modo de análise (luta/câmera na mão = dois lutadores)
  analysis_mode             text not null default 'single'
                              check (analysis_mode in ('single', 'two_fighters')),
  camera_mode               text not null default 'fixed'
                              check (camera_mode in ('fixed', 'handheld')),
  opponent_height_m         numeric(4,2)
                              check (opponent_height_m is null or opponent_height_m between 0.50 and 2.50),

  -- Vídeo (o arquivo não é guardado)
  fps                       numeric(7,2) not null,
  video_duration_s          numeric(8,2) not null,
  video_width               integer,
  video_height              integer,
  camera_distance_m         numeric(4,1),
  camera_note               text,

  -- Calibração (pixels -> metros). "body" = escala pelo tamanho do tronco (câmera na mão)
  calibration_method        text check (calibration_method in ('reference', 'height', 'body')),
  meters_per_pixel          double precision,
  calibration_uncertainty_pct numeric(5,1),
  calibration_quality       text check (calibration_quality in ('ok', 'warning')),

  -- Qualidade e rastreabilidade da análise
  detection_rate            numeric(4,3) check (detection_rate between 0 and 1),
  pose_model                text,          -- 'lite' | 'full' | 'heavy'
  analysis_version          text,          -- versão do seu código, para comparar resultados no futuro
  warnings                  jsonb not null default '[]'::jsonb,

  created_at                timestamptz not null default now()
);

create index if not exists sessions_athlete_idx on public.sessions (athlete_id, recorded_at desc);
create index if not exists sessions_coach_idx   on public.sessions (coach_id);


-- ---------------------------------------------------------------------
-- 3. GOLPES  (uma linha por golpe detectado)
-- ---------------------------------------------------------------------
create table if not exists public.strikes (
  id                   bigint generated always as identity primary key,
  coach_id             uuid not null default auth.uid()
                         references auth.users (id) on delete cascade,
  session_id           uuid not null
                         references public.sessions (id) on delete cascade,
  seq                  integer not null,            -- ordem do golpe na sessão (1, 2, 3...)
  fighter              text not null default 'athlete'
                         check (fighter in ('athlete', 'opponent')),

  -- Classificação automática
  type                 text not null,               -- jab, direto (cross), soco reto, gancho/soco curvo, teep (chute frontal), chute circular, joelhada
  strike_group         text not null check (strike_group in ('hand', 'foot', 'knee')),
  side                 text not null check (side in ('left', 'right')),
  segment              text not null check (segment in ('wrist', 'ankle', 'knee')),

  -- Tempos (segundos desde o início do vídeo)
  t_start_s            numeric(8,3) not null,
  t_peak_s             numeric(8,3) not null,
  t_end_s              numeric(8,3) not null,
  duration_ms          numeric(7,1) not null,
  time_to_peak_ms      numeric(7,1) not null,

  -- Cinemática
  peak_speed_ms        numeric(6,2) not null,
  mean_speed_ms        numeric(6,2),
  peak_accel_ms2       numeric(8,1),
  displacement_m       numeric(5,2),
  path_length_m        numeric(5,2),
  straightness         numeric(4,3),
  height_rel_hip_m     numeric(5,2),
  confidence           numeric(4,3),               -- visibilidade média do ponto durante o golpe
  target_proximity     numeric(5,2),               -- distância ao adversário, em comprimentos de tronco
  flags                text[] not null default '{}',  -- ex.: baixa_visibilidade, velocidade_implausivel

  -- Índices de potência (powerIndex.js)
  effective_mass_kg    numeric(5,2),
  momentum             numeric(7,2),               -- kg·m/s
  kinetic_energy_j     numeric(8,1),
  mean_power_w         numeric(9,1),
  accel_force_n        numeric(8,1),               -- força de aceleração (NÃO é força de impacto)
  momentum_per_kg      numeric(5,3),
  impact_force_n_est   numeric(8,1),               -- só preenchido depois de calibrar com sensor

  -- Validação humana (para medir a taxa de acerto do detector)
  manual_type          text,                       -- tipo correto, se o treinador corrigir
  false_positive       boolean not null default false,

  created_at           timestamptz not null default now(),

  unique (session_id, seq)
);

create index if not exists strikes_session_idx on public.strikes (session_id);
create index if not exists strikes_type_idx    on public.strikes (type);


-- ---------------------------------------------------------------------
-- 4. FORÇAS DE REFERÊNCIA  (medidas com sensor, para calibrar a estimativa)
-- ---------------------------------------------------------------------
create table if not exists public.reference_forces (
  strike_id    bigint primary key
                 references public.strikes (id) on delete cascade,
  coach_id     uuid not null default auth.uid()
                 references auth.users (id) on delete cascade,
  force_n      numeric(8,1) not null check (force_n > 0),   -- pico medido
  sensor       text not null,                               -- ex.: 'célula de carga', 'saco instrumentado'
  created_at   timestamptz not null default now()
);


-- ---------------------------------------------------------------------
-- 5. ATUALIZAÇÃO DE BANCOS ANTIGOS (modo luta)
--    Num banco novo, nada disto muda coisa alguma (as colunas já existem).
--    Num banco criado com a versão anterior, acrescenta o que faltava.
-- ---------------------------------------------------------------------

-- Tipo de treino ganha a opção "luta"
alter table public.sessions drop constraint if exists sessions_training_type_check;
alter table public.sessions
  add constraint sessions_training_type_check
  check (training_type in ('bag', 'pads', 'shadow', 'sparring', 'fight'));

-- Calibração ganha o método "corpo"
alter table public.sessions drop constraint if exists sessions_calibration_method_check;
alter table public.sessions
  add constraint sessions_calibration_method_check
  check (calibration_method in ('reference', 'height', 'body'));

-- Como a sessão foi analisada
alter table public.sessions
  add column if not exists analysis_mode text not null default 'single'
    check (analysis_mode in ('single', 'two_fighters')),
  add column if not exists camera_mode text not null default 'fixed'
    check (camera_mode in ('fixed', 'handheld')),
  add column if not exists opponent_height_m numeric(4,2)
    check (opponent_height_m is null or opponent_height_m between 0.50 and 2.50);

-- Cada golpe passa a dizer de quem é (atleta ou adversário)
alter table public.strikes
  add column if not exists fighter text not null default 'athlete'
    check (fighter in ('athlete', 'opponent')),
  add column if not exists target_proximity numeric(5,2);


-- ---------------------------------------------------------------------
-- 6. SEGURANÇA: Row Level Security
--    Regra: cada treinador acessa somente as próprias linhas.
-- ---------------------------------------------------------------------
alter table public.athletes         enable row level security;
alter table public.sessions         enable row level security;
alter table public.strikes          enable row level security;
alter table public.reference_forces enable row level security;

-- Atletas
drop policy if exists athletes_select on public.athletes;
create policy athletes_select on public.athletes
  for select to authenticated
  using (coach_id = (select auth.uid()));

drop policy if exists athletes_insert on public.athletes;
create policy athletes_insert on public.athletes
  for insert to authenticated
  with check (coach_id = (select auth.uid()) and consent_given = true);

drop policy if exists athletes_update on public.athletes;
create policy athletes_update on public.athletes
  for update to authenticated
  using (coach_id = (select auth.uid()))
  with check (coach_id = (select auth.uid()));

drop policy if exists athletes_delete on public.athletes;
create policy athletes_delete on public.athletes
  for delete to authenticated
  using (coach_id = (select auth.uid()));

-- Sessões (o atleta precisa ser do mesmo treinador)
drop policy if exists sessions_select on public.sessions;
create policy sessions_select on public.sessions
  for select to authenticated
  using (coach_id = (select auth.uid()));

drop policy if exists sessions_insert on public.sessions;
create policy sessions_insert on public.sessions
  for insert to authenticated
  with check (
    coach_id = (select auth.uid())
    and exists (
      select 1 from public.athletes a
      where a.id = athlete_id and a.coach_id = (select auth.uid())
    )
  );

drop policy if exists sessions_update on public.sessions;
create policy sessions_update on public.sessions
  for update to authenticated
  using (coach_id = (select auth.uid()))
  with check (coach_id = (select auth.uid()));

drop policy if exists sessions_delete on public.sessions;
create policy sessions_delete on public.sessions
  for delete to authenticated
  using (coach_id = (select auth.uid()));

-- Golpes (a sessão precisa ser do mesmo treinador)
drop policy if exists strikes_select on public.strikes;
create policy strikes_select on public.strikes
  for select to authenticated
  using (coach_id = (select auth.uid()));

drop policy if exists strikes_insert on public.strikes;
create policy strikes_insert on public.strikes
  for insert to authenticated
  with check (
    coach_id = (select auth.uid())
    and exists (
      select 1 from public.sessions s
      where s.id = session_id and s.coach_id = (select auth.uid())
    )
  );

drop policy if exists strikes_update on public.strikes;
create policy strikes_update on public.strikes
  for update to authenticated
  using (coach_id = (select auth.uid()))
  with check (coach_id = (select auth.uid()));

drop policy if exists strikes_delete on public.strikes;
create policy strikes_delete on public.strikes
  for delete to authenticated
  using (coach_id = (select auth.uid()));

-- Forças de referência (o golpe precisa ser do mesmo treinador)
drop policy if exists ref_forces_select on public.reference_forces;
create policy ref_forces_select on public.reference_forces
  for select to authenticated
  using (coach_id = (select auth.uid()));

drop policy if exists ref_forces_insert on public.reference_forces;
create policy ref_forces_insert on public.reference_forces
  for insert to authenticated
  with check (
    coach_id = (select auth.uid())
    and exists (
      select 1 from public.strikes k
      where k.id = strike_id and k.coach_id = (select auth.uid())
    )
  );

drop policy if exists ref_forces_update on public.reference_forces;
create policy ref_forces_update on public.reference_forces
  for update to authenticated
  using (coach_id = (select auth.uid()))
  with check (coach_id = (select auth.uid()));

drop policy if exists ref_forces_delete on public.reference_forces;
create policy ref_forces_delete on public.reference_forces
  for delete to authenticated
  using (coach_id = (select auth.uid()));


-- ---------------------------------------------------------------------
-- 7. VIEW para o dashboard: evolução por atleta, sessão e tipo de golpe
--    Conta só golpes do ATLETA (não do adversário), sem flags de baixa
--    confiabilidade e sem falsos positivos; usa o tipo corrigido pelo treinador.
--    security_invoker = true: a view respeita as regras de acesso acima.
-- ---------------------------------------------------------------------
create or replace view public.athlete_progress
with (security_invoker = true) as
select
  s.athlete_id,
  s.id                              as session_id,
  s.recorded_at,
  s.training_type,
  coalesce(k.manual_type, k.type)   as type,
  count(*)                          as strike_count,
  round(avg(k.peak_speed_ms), 2)    as mean_peak_speed_ms,
  max(k.peak_speed_ms)              as max_peak_speed_ms,
  round(avg(k.momentum), 2)         as mean_momentum,
  max(k.momentum)                   as max_momentum,
  round(avg(k.kinetic_energy_j), 1) as mean_energy_j,
  round(count(*) / nullif(s.video_duration_s / 60.0, 0), 1) as strikes_per_minute
from public.sessions s
join public.strikes k on k.session_id = s.id
where cardinality(k.flags) = 0
  and k.false_positive = false
  and k.fighter = 'athlete'
group by s.athlete_id, s.id, s.recorded_at, s.training_type, s.video_duration_s, coalesce(k.manual_type, k.type);


-- ---------------------------------------------------------------------
-- LGPD: apagar um atleta apaga, em cascata, todas as sessões, golpes e
-- forças de referência dele:
--     delete from public.athletes where id = '<id do atleta>';
--
-- Para recriar tudo do zero (APAGA OS DADOS):
--     drop view  if exists public.athlete_progress;
--     drop table if exists public.reference_forces, public.strikes,
--                          public.sessions, public.athletes cascade;
-- ---------------------------------------------------------------------
