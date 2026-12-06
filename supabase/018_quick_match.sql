-- Migration 018: create a weekly match by copying the latest match.
-- Run after migrations 001-017.

CREATE OR REPLACE FUNCTION public.get_group_quick_match_status(p_token text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.group_attendance_links l
     WHERE l.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
       AND l.revoked_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.matches m
          WHERE m.group_id = l.group_id AND m.status = 'scheduled'
       )
       AND EXISTS (
         SELECT 1 FROM public.matches m
          WHERE m.group_id = l.group_id
       )
  );
$$;

CREATE OR REPLACE FUNCTION public.create_quick_match(
  p_group_id uuid,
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
  -- Serialize quick-match creation for this group, preventing simultaneous duplicates.
  SELECT g.id INTO v_group_id
    FROM public.football_groups g
   WHERE g.id = p_group_id
   FOR UPDATE;

  IF v_group_id IS NULL THEN
    RAISE EXCEPTION 'Grupo inválido.';
  END IF;

  IF p_token IS NULL THEN
    IF NOT public.is_group_admin(v_group_id) THEN
      RAISE EXCEPTION 'Somente administradores podem criar jogos.';
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.group_attendance_links l
       WHERE l.group_id = v_group_id
         AND l.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
         AND l.revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Link do grupo inválido.';
    END IF;
  END IF;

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
  SELECT m.id, m.title, m.starts_at
    FROM public.matches m
   WHERE m.id = v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_quick_match_status(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_group_quick_match_status(text) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.create_quick_match(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_quick_match(uuid, text) TO anon, authenticated;
