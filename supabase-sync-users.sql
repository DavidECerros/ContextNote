-- Habilita password_hash como NULL en public.users
ALTER TABLE public.users
ALTER COLUMN password_hash DROP NOT NULL;

-- Crea el trigger para sincronizar auth.users → public.users automáticamente
CREATE OR REPLACE FUNCTION public.sync_auth_user_to_public_users()
RETURNS trigger AS $$
BEGIN
  INSERT INTO public.users (
    user_id,
    email,
    password_hash,
    full_name,
    avatar_url,
    timezone,
    is_active,
    created_at,
    updated_at
  )
  VALUES (
    NEW.id,
    NEW.email,
    '',
    COALESCE(NEW.raw_user_meta_data->>'name', NEW.email),
    NEW.raw_user_meta_data->>'avatar_url',
    'UTC',
    TRUE,
    NOW(),
    NOW()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    email = excluded.email,
    full_name = excluded.full_name,
    avatar_url = excluded.avatar_url,
    updated_at = NOW();

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS sync_auth_user_to_public_users ON auth.users;

CREATE TRIGGER sync_auth_user_to_public_users
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.sync_auth_user_to_public_users();
