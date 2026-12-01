-- App Motorista: o administrador da oficina entra no app com a senha do sistema web.
-- A senha própria do app deixa de existir (coluna mantida, opcional e sem uso).
ALTER TABLE "app_admin_credentials" ALTER COLUMN "senha_hash" DROP NOT NULL;
ALTER TABLE "app_admin_credentials" ALTER COLUMN "must_change_password" SET DEFAULT false;
UPDATE "app_admin_credentials" SET "senha_hash" = NULL, "must_change_password" = false;
