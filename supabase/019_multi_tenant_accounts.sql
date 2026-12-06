-- Migration 019: create a football group automatically for new MeuFut accounts
-- and remove the need for a hard-coded GROUP_ID in the frontend.
-- Run after migrations 001-018.

-- New users created by the MeuFut signup form receive one group and an admin
-- membership in the same transaction as the auth.users insert.
CREATE OR REPLACE FUNCTION public.meufut_create_group_for_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_group_name text;
  v_display_name text;
  v_group_id uuid;
  v_token text;
BEGIN
  IF COALESCE(NEW.raw_user_meta_data->>'meufut_create_group', 'false') <> 'true' THEN
    RETURN NEW;
  END IF;

  v_group_name := NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data->>'group_name', '')), '');
  v_display_name := NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data->>'display_name', '')), '');

  IF v_group_name IS NULL OR pg_catalog.char_length(v_group_name) < 2 OR pg_catalog.char_length(v_group_name) > 100 THEN
    RAISE EXCEPTION 'Informe um nome de grupo entre 2 e 100 caracteres.';
  END IF;

  IF v_display_name IS NULL OR pg_catalog.char_length(v_display_name) < 2 OR pg_catalog.char_length(v_display_name) > 100 THEN
    v_display_name := COALESCE(NULLIF(pg_catalog.split_part(NEW.email, '@', 1), ''), 'Administrador');
  END IF;

  INSERT INTO public.football_groups(name, created_by)
  VALUES (v_group_name, NEW.id)
  RETURNING id INTO v_group_id;

  INSERT INTO public.group_members(group_id, user_id, display_name, role, active)
  VALUES (v_group_id, NEW.id, v_display_name, 'admin', true);

  -- Keep the raw token only in the admin-readable token_value column;
  -- public RPCs validate its SHA-256 hash.
  v_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.group_attendance_links(group_id, token_hash, token_value, created_by)
  VALUES (
    v_group_id,
    pg_catalog.encode(extensions.digest(v_token, 'sha256'), 'hex'),
    v_token,
    NEW.id
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS meufut_create_group_after_signup ON auth.users;
CREATE TRIGGER meufut_create_group_after_signup
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.meufut_create_group_for_new_user();

-- Return the current user's groups. Membership is always derived from auth.uid().
CREATE OR REPLACE FUNCTION public.get_my_football_groups()
RETURNS TABLE(group_id uuid, group_name text, member_id uuid, member_role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT g.id, g.name, gm.id, gm.role
    FROM public.group_members gm
    JOIN public.football_groups g ON g.id = gm.group_id
   WHERE gm.user_id = (SELECT auth.uid())
     AND gm.active = true
   ORDER BY g.created_at, g.name;
$$;


-- The former public-by-UUID balance endpoint is now restricted to authenticated
-- members of the requested group. Public sharing uses the unguessable token RPC.
CREATE OR REPLACE FUNCTION public.get_group_balance(p_group_id uuid)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_balance bigint;
BEGIN
  IF p_group_id IS NULL OR NOT public.is_group_member(p_group_id) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT COALESCE(SUM(CASE WHEN ct.type = 'income' THEN ct.amount_cents ELSE -ct.amount_cents END), 0)::bigint
    INTO v_balance
    FROM public.cash_transactions ct
   WHERE ct.group_id = p_group_id;

  RETURN v_balance;
END;
$$;

-- The former public-by-UUID history endpoint is now restricted to group members.
CREATE OR REPLACE FUNCTION public.get_public_match_history(p_group_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_history jsonb;
BEGIN
  IF p_group_id IS NULL OR NOT public.is_group_member(p_group_id) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'match_id', m.id,
        'title', m.title,
        'starts_at', m.starts_at,
        'location', m.location,
        'closed_at', m.closed_at,
        'vest_washer_name', m.vest_washer_name,
        'teams', COALESCE(
          (
            SELECT pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'id', t.id,
                'name', t.name,
                'score', t.score,
                'players', COALESCE(
                  (
                    SELECT pg_catalog.jsonb_agg(gm.display_name ORDER BY gm.display_name)
                      FROM public.team_players tp
                      JOIN public.group_members gm ON gm.id = tp.member_id
                     WHERE tp.team_id = t.id
                  ),
                  '[]'::pg_catalog.jsonb
                )
              ) ORDER BY t.name
            )
              FROM public.teams t
             WHERE t.match_id = m.id
          ),
          '[]'::pg_catalog.jsonb
        )
      ) ORDER BY COALESCE(m.closed_at, m.starts_at) DESC, m.starts_at DESC
    ),
    '[]'::pg_catalog.jsonb
  ) INTO v_history
    FROM public.matches m
   WHERE m.group_id = p_group_id
     AND m.status = 'completed';

  RETURN v_history;
END;
$$;

-- Public balance lookup through the group's unguessable attendance token.
CREATE OR REPLACE FUNCTION public.get_public_group_balance(p_token text)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT pg_catalog.sum(CASE WHEN ct.type = 'income' THEN ct.amount_cents ELSE -ct.amount_cents END)::bigint
        FROM public.cash_transactions ct
       WHERE ct.group_id = l.group_id
    ),
    0::bigint
  )
    FROM public.group_attendance_links l
   WHERE l.token_hash = pg_catalog.encode(extensions.digest(p_token, 'sha256'), 'hex')
     AND l.revoked_at IS NULL;
$$;

-- Public read-only history lookup through the same unguessable group token.
CREATE OR REPLACE FUNCTION public.get_public_match_history_by_token(p_token text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'match_id', m.id,
          'title', m.title,
          'starts_at', m.starts_at,
          'location', m.location,
          'closed_at', m.closed_at,
          'vest_washer_name', m.vest_washer_name,
          'teams', COALESCE(
            (
              SELECT pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object(
                  'id', t.id,
                  'name', t.name,
                  'score', t.score,
                  'players', COALESCE(
                    (
                      SELECT pg_catalog.jsonb_agg(gm.display_name ORDER BY gm.display_name)
                        FROM public.team_players tp
                        JOIN public.group_members gm ON gm.id = tp.member_id
                       WHERE tp.team_id = t.id
                    ),
                    '[]'::pg_catalog.jsonb
                  )
                ) ORDER BY t.name
              )
                FROM public.teams t
               WHERE t.match_id = m.id
            ),
            '[]'::pg_catalog.jsonb
          )
        ) ORDER BY COALESCE(m.closed_at, m.starts_at) DESC, m.starts_at DESC
      )
        FROM public.matches m
       WHERE m.group_id = l.group_id
         AND m.status = 'completed'
    ),
    '[]'::pg_catalog.jsonb
  )
    FROM public.group_attendance_links l
   WHERE l.token_hash = pg_catalog.encode(extensions.digest(p_token, 'sha256'), 'hex')
     AND l.revoked_at IS NULL;
$$;

-- Allow the public quick-game action to identify its group from the token.
-- Admin calls still require a valid group membership with the admin role.
CREATE OR REPLACE FUNCTION public.create_quick_match(
  p_group_id uuid DEFAULT NULL,
  p_token text DEFAULT NULL
)
RETURNS TABLE(match_id uuid, match_title text, starts_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_group_id uuid;
  v_source public.matches%ROWTYPE;
  v_title text;
  v_match text[];
  v_new_id uuid;
BEGIN
  IF p_token IS NULL THEN
    v_group_id := p_group_id;
    IF v_group_id IS NULL OR NOT public.is_group_admin(v_group_id) THEN
      RAISE EXCEPTION 'Somente administradores podem criar jogos.';
    END IF;
  ELSE
    SELECT l.group_id INTO v_group_id
      FROM public.group_attendance_links l
     WHERE l.token_hash = pg_catalog.encode(extensions.digest(p_token, 'sha256'), 'hex')
       AND l.revoked_at IS NULL;
    IF v_group_id IS NULL THEN
      RAISE EXCEPTION 'Link do grupo inválido.';
    END IF;
  END IF;

  -- Serialize creation by group so two simultaneous requests cannot duplicate.
  PERFORM 1 FROM public.football_groups g WHERE g.id = v_group_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grupo inválido.'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.matches m
     WHERE m.group_id = v_group_id AND m.status = 'scheduled'
  ) THEN
    RAISE EXCEPTION 'Já existe um jogo em aberto neste grupo.';
  END IF;

  SELECT m.* INTO v_source
    FROM public.matches m
   WHERE m.group_id = v_group_id
   ORDER BY m.created_at DESC, m.starts_at DESC
   LIMIT 1;

  IF v_source.id IS NULL THEN
    RAISE EXCEPTION 'Ainda não existe um jogo anterior para usar como modelo.';
  END IF;

  v_title := v_source.title;
  v_match := pg_catalog.regexp_match(v_title, '([0-9]+)([^0-9]*)$');
  IF v_match IS NULL THEN
    v_title := v_title || ' 2';
  ELSE
    v_title := pg_catalog.regexp_replace(
      v_title,
      '([0-9]+)([^0-9]*)$',
      ((v_match[1]::numeric + 1)::text) || v_match[2]
    );
  END IF;

  INSERT INTO public.matches(group_id, title, starts_at, location, player_limit, status)
  VALUES (
    v_group_id,
    v_title,
    v_source.starts_at + interval '7 days',
    v_source.location,
    v_source.player_limit,
    'scheduled'
  )
  RETURNING id INTO v_new_id;

  RETURN QUERY
  SELECT m.id, m.title, m.starts_at FROM public.matches m WHERE m.id = v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_football_groups() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_football_groups() TO authenticated;
REVOKE ALL ON FUNCTION public.get_group_balance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_balance(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_public_match_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_match_history(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_public_group_balance(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_group_balance(text) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_match_history_by_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_match_history_by_token(text) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.create_quick_match(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_quick_match(uuid, text) TO anon, authenticated;
