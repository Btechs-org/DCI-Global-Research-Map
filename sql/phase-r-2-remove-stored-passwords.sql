-- Phase R-2: remove the stored passwords.
--
-- The website no longer offers a password anywhere: people sign in with Google
-- or a one-time code sent to their email, and staff add a code from an
-- authenticator app. This file removes the password hashes that older accounts
-- still carry, so a password that leaked or was guessed opens nothing.
--
-- Accounts are not otherwise changed and nobody is signed out. An account whose
-- password is removed signs in next time with a one-time code to the same email
-- address, or with Google.
--
-- Run it only after you have signed in with a one-time code yourself.
-- This cannot be reversed: the hashes are gone. Supabase does not let a project
-- switch password sign-in off, so a password could only return if someone signed
-- in and set one through the API; the website gives no way to do that.

UPDATE auth.users
   SET encrypted_password = ''
 WHERE encrypted_password IS NOT NULL AND encrypted_password <> '';

-- Check: should show 0.
SELECT count(*) AS accounts_with_a_password
  FROM auth.users
 WHERE encrypted_password IS NOT NULL AND encrypted_password <> '';
