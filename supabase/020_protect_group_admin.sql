-- Migration 020: protect administrator memberships from accidental removal.
-- Run after migrations 001-019.

-- Restore the group creator as an active administrator. This repairs groups
-- where the creator's group_members row was accidentally deleted or disabled.
INSERT INTO public.group_members (group_id, user_id, display_name, role, active)
SELECT
  g.id,
  g.created_by,
  COALESCE(
    NULLIF(pg_catalog.btrim(u.raw_user_meta_data->>'display_name'), ''),
    NULLIF(pg_catalog.split_part(u.email, '@', 1), ''),
    'Administrador'
  ),
  'admin',
  true
FROM public.football_groups g
JOIN auth.users u ON u.id = g.created_by
ON CONFLICT (group_id, user_id) WHERE user_id IS NOT NULL
DO UPDATE SET role = 'admin', active = true;

CREATE OR REPLACE FUNCTION public.protect_group_admin_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_remaining_admins integer;
  v_removing_admin boolean := false;
BEGIN
  -- Allow cascading deletion when the parent group itself is being deleted.
  IF NOT EXISTS (
    SELECT 1 FROM public.football_groups g WHERE g.id = OLD.group_id
  ) THEN
    RETURN OLD;
  END IF;

  IF OLD.role = 'admin' AND OLD.active THEN
    IF TG_OP = 'DELETE' THEN
      v_removing_admin := true;
    ELSE
      v_removing_admin := NOT NEW.active
        OR NEW.role <> 'admin'
        OR NEW.user_id IS DISTINCT FROM OLD.user_id;
    END IF;
  END IF;

  IF v_removing_admin THEN
    IF OLD.user_id IS NOT NULL AND OLD.user_id = (SELECT auth.uid()) THEN
      RAISE EXCEPTION 'Você não pode desativar ou remover sua própria conta administradora.';
    END IF;

    SELECT count(*)::integer
      INTO v_remaining_admins
      FROM public.group_members gm
     WHERE gm.group_id = OLD.group_id
       AND gm.role = 'admin'
       AND gm.active = true
       AND gm.id <> OLD.id;

    IF v_remaining_admins = 0 THEN
      RAISE EXCEPTION 'O grupo precisa ter pelo menos um administrador ativo.';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_group_admin_membership ON public.group_members;
CREATE TRIGGER protect_group_admin_membership
BEFORE UPDATE OR DELETE ON public.group_members
FOR EACH ROW
EXECUTE FUNCTION public.protect_group_admin_membership();
