-- Cria o primeiro administrador.
-- 1) No Supabase: Authentication → Users → Add user → crie o usuário (ex.: admin@suaempresa.com) com senha.
-- 2) Rode o comando abaixo no SQL Editor trocando o e-mail.
insert into public.profiles (id, role, full_name, email)
select id, 'admin', 'Administrador', email from auth.users where email = 'admin@suaempresa.com'
on conflict (id) do update set role = 'admin';
