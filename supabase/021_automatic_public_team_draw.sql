-- Migration 021: automatic two-team draw on public attendance changes.
-- Rebuilds the public division whenever a confirmed player confirms/cancels.
-- The draw is stored in teams/team_players and is therefore shared by everyone.

CREATE OR REPLACE FUNCTION public.refresh_automatic_attendance_teams()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_match_id uuid;
  v_match_status text;
  v_confirmed_count integer;
  v_team_a uuid;
  v_team_b uuid;
  v_team_a_count integer := 0;
  v_team_b_count integer := 0;
  v_a_attack numeric := 0;
  v_a_defense numeric := 0;
  v_a_history numeric := 0;
  v_b_attack numeric := 0;
  v_b_defense numeric := 0;
  v_b_history numeric := 0;
  v_cost_a numeric;
  v_cost_b numeric;
  v_target_team uuid;
  v_player record;
  v_keeper record;
  v_keeper_team uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_match_id := OLD.match_id;
    IF OLD.status <> 'confirmed' THEN RETURN OLD; END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    v_match_id := NEW.match_id;
    IF OLD.status <> 'confirmed' AND NEW.status <> 'confirmed' THEN
      RETURN NEW;
    END IF;
  ELSE
    v_match_id := NEW.match_id;
    IF NEW.status <> 'confirmed' THEN RETURN NEW; END IF;
  END IF;

  -- Serialize concurrent confirmations/cancellations for this match.
  SELECT m.status INTO v_match_status
    FROM public.matches m
   WHERE m.id = v_match_id
   FOR UPDATE;
  IF v_match_status IS DISTINCT FROM 'scheduled' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  SELECT pg_catalog.count(*)::integer INTO v_confirmed_count
    FROM public.attendance a
    JOIN public.group_members gm ON gm.id = a.member_id
   WHERE a.match_id = v_match_id
     AND a.status = 'confirmed'
     AND gm.active = true;

  -- Below ten confirmed players, there must be no automatic division.
  DELETE FROM public.teams t WHERE t.match_id = v_match_id;
  IF v_confirmed_count < 10 THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  INSERT INTO public.teams(match_id, name) VALUES (v_match_id, 'Time A') RETURNING id INTO v_team_a;
  INSERT INTO public.teams(match_id, name) VALUES (v_match_id, 'Time B') RETURNING id INTO v_team_b;

  -- Give one eligible goalkeeper to each side when at least two are available.
  FOR v_keeper IN
    SELECT gm.id, gm.skill_level, gm.attack_level, gm.defense_level, gm.historical_level
      FROM public.attendance a
      JOIN public.group_members gm ON gm.id = a.member_id
     WHERE a.match_id = v_match_id AND a.status = 'confirmed' AND gm.active
       AND (gm.is_goalkeeper OR gm.is_line_goalkeeper)
     ORDER BY gm.is_goalkeeper DESC, gm.is_line_goalkeeper DESC, random()
     LIMIT 2
  LOOP
    IF v_team_a_count = 0 THEN
      v_keeper_team := v_team_a;
      v_team_a_count := v_team_a_count + 1;
      v_a_attack := v_a_attack + COALESCE(v_keeper.attack_level, v_keeper.skill_level, 3);
      v_a_defense := v_a_defense + COALESCE(v_keeper.defense_level, v_keeper.skill_level, 3);
      v_a_history := v_a_history + COALESCE(v_keeper.historical_level, v_keeper.skill_level, 3);
    ELSE
      v_keeper_team := v_team_b;
      v_team_b_count := v_team_b_count + 1;
      v_b_attack := v_b_attack + COALESCE(v_keeper.attack_level, v_keeper.skill_level, 3);
      v_b_defense := v_b_defense + COALESCE(v_keeper.defense_level, v_keeper.skill_level, 3);
      v_b_history := v_b_history + COALESCE(v_keeper.historical_level, v_keeper.skill_level, 3);
    END IF;
    INSERT INTO public.team_players(
      team_id, member_id, skill_level_at_draw, is_assigned_goalkeeper,
      attack_level_at_draw, defense_level_at_draw, historical_level_at_draw
    ) VALUES (
      v_keeper_team, v_keeper.id, COALESCE(v_keeper.skill_level, 3), true,
      COALESCE(v_keeper.attack_level, v_keeper.skill_level, 3),
      COALESCE(v_keeper.defense_level, v_keeper.skill_level, 3),
      COALESCE(v_keeper.historical_level, v_keeper.skill_level, 3)
    );
  END LOOP;

  -- Distribute remaining players by the lowest projected imbalance across
  -- attack, defense and historical ratings, keeping team sizes as even as possible.
  FOR v_player IN
    SELECT gm.id, gm.skill_level, gm.attack_level, gm.defense_level, gm.historical_level
      FROM public.attendance a
      JOIN public.group_members gm ON gm.id = a.member_id
     WHERE a.match_id = v_match_id AND a.status = 'confirmed' AND gm.active
       AND NOT EXISTS (
         SELECT 1 FROM public.team_players tp
         WHERE tp.member_id = gm.id AND tp.team_id IN (v_team_a, v_team_b)
       )
     ORDER BY ((COALESCE(gm.attack_level, gm.skill_level, 3)
              + COALESCE(gm.defense_level, gm.skill_level, 3)
              + COALESCE(gm.historical_level, gm.skill_level, 3)) / 3.0) DESC,
              random()
  LOOP
    v_cost_a := 1e9;
    v_cost_b := 1e9;
    IF v_team_a_count <= v_team_b_count THEN
      v_cost_a := power((v_a_attack + COALESCE(v_player.attack_level, v_player.skill_level, 3)) - v_b_attack, 2)
                + power((v_a_defense + COALESCE(v_player.defense_level, v_player.skill_level, 3)) - v_b_defense, 2)
                + power((v_a_history + COALESCE(v_player.historical_level, v_player.skill_level, 3)) - v_b_history, 2);
    END IF;
    IF v_team_b_count <= v_team_a_count THEN
      v_cost_b := power(v_a_attack - (v_b_attack + COALESCE(v_player.attack_level, v_player.skill_level, 3)), 2)
                + power(v_a_defense - (v_b_defense + COALESCE(v_player.defense_level, v_player.skill_level, 3)), 2)
                + power(v_a_history - (v_b_history + COALESCE(v_player.historical_level, v_player.skill_level, 3)), 2);
    END IF;
    IF v_cost_a < v_cost_b OR (v_cost_a = v_cost_b AND random() < 0.5) THEN
      v_target_team := v_team_a;
      v_team_a_count := v_team_a_count + 1;
      v_a_attack := v_a_attack + COALESCE(v_player.attack_level, v_player.skill_level, 3);
      v_a_defense := v_a_defense + COALESCE(v_player.defense_level, v_player.skill_level, 3);
      v_a_history := v_a_history + COALESCE(v_player.historical_level, v_player.skill_level, 3);
    ELSE
      v_target_team := v_team_b;
      v_team_b_count := v_team_b_count + 1;
      v_b_attack := v_b_attack + COALESCE(v_player.attack_level, v_player.skill_level, 3);
      v_b_defense := v_b_defense + COALESCE(v_player.defense_level, v_player.skill_level, 3);
      v_b_history := v_b_history + COALESCE(v_player.historical_level, v_player.skill_level, 3);
    END IF;
    INSERT INTO public.team_players(
      team_id, member_id, skill_level_at_draw, is_assigned_goalkeeper,
      attack_level_at_draw, defense_level_at_draw, historical_level_at_draw
    ) VALUES (
      v_target_team, v_player.id, COALESCE(v_player.skill_level, 3), false,
      COALESCE(v_player.attack_level, v_player.skill_level, 3),
      COALESCE(v_player.defense_level, v_player.skill_level, 3),
      COALESCE(v_player.historical_level, v_player.skill_level, 3)
    );
  END LOOP;

  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

DROP TRIGGER IF EXISTS attendance_auto_team_draw ON public.attendance;
CREATE TRIGGER attendance_auto_team_draw
AFTER INSERT OR UPDATE OF status OR DELETE ON public.attendance
FOR EACH ROW EXECUTE FUNCTION public.refresh_automatic_attendance_teams();
REVOKE ALL ON FUNCTION public.refresh_automatic_attendance_teams() FROM PUBLIC, anon, authenticated;


-- Seed the automatic division for already-scheduled matches that currently
-- have ten or more active confirmed players.
DO $$
DECLARE
  v_match record;
BEGIN
  FOR v_match IN
    SELECT m.id
      FROM public.matches m
      JOIN public.attendance a ON a.match_id = m.id AND a.status = 'confirmed'
      JOIN public.group_members gm ON gm.id = a.member_id AND gm.active = true
     WHERE m.status = 'scheduled'
     GROUP BY m.id
    HAVING pg_catalog.count(*) >= 10
  LOOP
    UPDATE public.attendance a
       SET status = a.status
     WHERE a.id = (
       SELECT a2.id FROM public.attendance a2
        WHERE a2.match_id = v_match.id AND a2.status = 'confirmed'
        ORDER BY a2.member_id LIMIT 1
     );
  END LOOP;
END;
$$;

-- Public read-only projection for the group attendance link. Only scheduled
-- matches belonging to the supplied, currently valid group token are exposed.
CREATE OR REPLACE FUNCTION public.get_public_automatic_teams(p_token text, p_match_id uuid)
RETURNS TABLE(team_name text, player_name text, is_goalkeeper boolean, team_order integer, player_order integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT t.name,
         gm.display_name,
         COALESCE(tp.is_assigned_goalkeeper, false),
         CASE WHEN t.name = 'Time A' THEN 1 ELSE 2 END,
         row_number() OVER (
           PARTITION BY t.id
           ORDER BY COALESCE(tp.is_assigned_goalkeeper, false) DESC,
                    gm.display_name
         )::integer
    FROM public.group_attendance_links l
    JOIN public.matches m ON m.group_id = l.group_id
    JOIN public.teams t ON t.match_id = m.id
    JOIN public.team_players tp ON tp.team_id = t.id
    JOIN public.group_members gm ON gm.id = tp.member_id
   WHERE l.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     AND l.revoked_at IS NULL
     AND m.id = p_match_id
     AND m.status = 'scheduled'
     AND t.name IN ('Time A', 'Time B')
   ORDER BY CASE WHEN t.name = 'Time A' THEN 1 ELSE 2 END,
            COALESCE(tp.is_assigned_goalkeeper, false) DESC,
            gm.display_name;
$$;

REVOKE ALL ON FUNCTION public.get_public_automatic_teams(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_automatic_teams(text, uuid) TO anon, authenticated;
