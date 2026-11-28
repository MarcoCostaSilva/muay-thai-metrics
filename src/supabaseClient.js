/**
 * supabaseClient.js
 * ---------------------------------------------------------------
 * Cria UMA conexão com o Supabase, usada pelo resto do app.
 *
 * Dependência:  npm install @supabase/supabase-js
 * Configuração: copie ".env.example" para ".env" e preencha.
 *
 * Uso:
 *   import { supabase } from "./supabaseClient.js";
 *   const { data, error } = await supabase.from("athletes").select("*");
 */

import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !key) {
  throw new Error(
    "Supabase não configurado: crie o arquivo .env a partir do .env.example " +
      "e reinicie o 'npm run dev'."
  );
}

export const supabase = createClient(url, key, {
  auth: {
    persistSession: true, // mantém o login ao recarregar a página
    autoRefreshToken: true,
  },
});
