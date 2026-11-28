/**
 * auth.js
 * ---------------------------------------------------------------
 * Login, cadastro e sessão do treinador (Supabase Auth).
 * Cada treinador só enxerga os próprios atletas: isso é garantido
 * no banco pelas regras RLS do supabase/schema.sql.
 *
 * Uso:
 *   import { signUp, signIn, signOut, getUser, onAuthChange } from "./auth.js";
 *
 *   await signIn("treinador@email.com", "minhasenha123");
 *   onAuthChange((user) => (user ? mostrarApp() : mostrarLogin()));
 *
 * Todas as funções de ação devolvem { ok, ... } ou lançam AuthError com
 * mensagem em português, pronta para mostrar na tela.
 */

import { supabase } from "./supabaseClient.js";

const MIN_PASSWORD = 8;

export class AuthError extends Error {}

/** Traduz as mensagens mais comuns do Supabase Auth. */
function translate(error) {
  const msg = (error?.message || "").toLowerCase();
  if (msg.includes("invalid login credentials")) return "E-mail ou senha incorretos.";
  if (msg.includes("email not confirmed")) return "Confirme seu e-mail antes de entrar (veja sua caixa de entrada).";
  if (msg.includes("already registered") || msg.includes("already been registered"))
    return "Este e-mail já está cadastrado.";
  if (msg.includes("password should be at least")) return `A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`;
  if (msg.includes("rate limit") || msg.includes("too many"))
    return "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
  if (msg.includes("failed to fetch") || msg.includes("network"))
    return "Sem conexão com o servidor. Verifique sua internet.";
  return error?.message || "Erro inesperado de autenticação.";
}

function checkEmail(email) {
  if (!/^\S+@\S+\.\S+$/.test((email || "").trim())) throw new AuthError("Informe um e-mail válido.");
}

function checkPassword(password) {
  if (!password || password.length < MIN_PASSWORD) {
    throw new AuthError(`A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`);
  }
}

/**
 * Cria a conta do treinador.
 * Por padrão o Supabase exige confirmar o e-mail: nesse caso `needsEmailConfirmation`
 * vem true e o usuário só entra depois de clicar no link recebido.
 * @param {{ name?: string }} [profile]  guardado nos metadados do usuário
 */
export async function signUp(email, password, profile = {}) {
  checkEmail(email);
  checkPassword(password);

  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: { data: { name: profile.name?.trim() || null } },
  });
  if (error) throw new AuthError(translate(error));

  return { ok: true, user: data.user, needsEmailConfirmation: !data.session };
}

export async function signIn(email, password) {
  checkEmail(email);
  if (!password) throw new AuthError("Informe a senha.");

  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw new AuthError(translate(error));
  return { ok: true, user: data.user };
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw new AuthError(translate(error));
  return { ok: true };
}

/** Envia e-mail de redefinição de senha. `redirectTo` = página do seu app que trata a nova senha. */
export async function requestPasswordReset(email, redirectTo = window.location.origin) {
  checkEmail(email);
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
  if (error) throw new AuthError(translate(error));
  return { ok: true };
}

/** Define a nova senha (use depois que o usuário voltou pelo link do e-mail). */
export async function updatePassword(newPassword) {
  checkPassword(newPassword);
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new AuthError(translate(error));
  return { ok: true };
}

/** Usuário logado ou null. Lê da sessão guardada no navegador (não faz chamada de rede). */
export async function getUser() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
}

/**
 * Avisa quando o usuário entra ou sai. Chama o callback já com o estado atual.
 * Retorna uma função para cancelar a inscrição.
 * @param {(user: object|null, event: string) => void} callback
 */
export function onAuthChange(callback) {
  getUser().then((user) => callback(user, "INITIAL_SESSION"));
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    callback(session?.user ?? null, event);
  });
  return () => data.subscription.unsubscribe();
}

/** Para páginas protegidas: devolve o usuário ou lança erro se não estiver logado. */
export async function requireUser() {
  const user = await getUser();
  if (!user) throw new AuthError("Faça login para continuar.");
  return user;
}
