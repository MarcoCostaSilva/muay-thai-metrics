/**
 * athletesRepo.js
 * ---------------------------------------------------------------
 * Cadastro de atletas no Supabase (tabela "athletes" do schema.sql).
 * Só o treinador logado enxerga os próprios atletas (regras RLS no banco).
 *
 * Uso:
 *   import { createAthlete, listAthletes } from "./data/athletesRepo.js";
 *
 *   await createAthlete({
 *     name: "João Silva", sex: "male", heightM: 1.75, massKg: 70,
 *     stance: "orthodox", consentGiven: true,
 *   });
 *   const atletas = await listAthletes();   // [{ id, name, heightM, massKg, ... }]
 *
 * Os objetos usam camelCase (heightM); o banco usa snake_case (height_m).
 * A conversão é feita aqui.
 */

import { supabase } from "../supabaseClient.js";

/** Versão do termo de consentimento aceito. Troque quando o texto do termo mudar. */
export const CONSENT_VERSION = "2026-10-v1";

export class DataError extends Error {}

/** Converte a resposta do Supabase em dado ou erro em português. */
export function unwrap({ data, error }) {
  if (error) {
    if (error.code === "42501" || /row-level security/i.test(error.message)) {
      throw new DataError("Sem permissão para esta operação (faça login ou verifique se o registro é seu).");
    }
    if (error.code === "23514") {
      throw new DataError("Algum valor está fora do permitido (confira altura, peso e demais campos).");
    }
    if (error.code === "PGRST116") {
      throw new DataError("Registro não encontrado.");
    }
    throw new DataError(error.message || "Erro ao acessar o banco de dados.");
  }
  return data;
}

function fromRow(r) {
  return {
    id: r.id,
    name: r.name,
    birthDate: r.birth_date,
    sex: r.sex,
    heightM: r.height_m == null ? null : Number(r.height_m),
    massKg: r.mass_kg == null ? null : Number(r.mass_kg),
    stance: r.stance,
    consentGiven: r.consent_given,
    consentAt: r.consent_at,
    consentVersion: r.consent_version,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function validate(a, { partial = false } = {}) {
  const has = (k) => a[k] !== undefined;
  if (!partial || has("name")) {
    if (!a.name || !a.name.trim()) throw new DataError("Informe o nome do atleta.");
  }
  if (!partial || has("sex")) {
    if (!["male", "female"].includes(a.sex)) throw new DataError("Informe o sexo (male ou female).");
  }
  if (!partial || has("heightM")) {
    if (!(a.heightM >= 0.5 && a.heightM <= 2.5)) throw new DataError("Altura inválida: informe em metros (ex.: 1.75).");
  }
  if (!partial || has("massKg")) {
    if (!(a.massKg >= 30 && a.massKg <= 200)) throw new DataError("Peso inválido: informe em kg (entre 30 e 200).");
  }
  if (has("stance") && !["orthodox", "southpaw"].includes(a.stance)) {
    throw new DataError("Base inválida (orthodox ou southpaw).");
  }
}

function toRow(a) {
  const map = {
    name: a.name?.trim(),
    birth_date: a.birthDate,
    sex: a.sex,
    height_m: a.heightM,
    mass_kg: a.massKg,
    stance: a.stance,
    notes: a.notes,
  };
  return Object.fromEntries(Object.entries(map).filter(([, v]) => v !== undefined));
}

/** Lista os atletas do treinador, em ordem alfabética. */
export async function listAthletes() {
  const rows = unwrap(await supabase.from("athletes").select("*").order("name", { ascending: true }));
  return rows.map(fromRow);
}

export async function getAthlete(id) {
  return fromRow(unwrap(await supabase.from("athletes").select("*").eq("id", id).single()));
}

/**
 * Cadastra um atleta. O consentimento (LGPD) é obrigatório: sem
 * `consentGiven: true` o cadastro é recusado (aqui e também no banco).
 */
export async function createAthlete(input) {
  validate(input);
  if (input.consentGiven !== true) {
    throw new DataError("É necessário o consentimento do atleta (ou do responsável, se menor de idade).");
  }
  const row = {
    ...toRow(input),
    stance: input.stance ?? "orthodox",
    consent_given: true,
    consent_at: new Date().toISOString(),
    consent_version: input.consentVersion ?? CONSENT_VERSION,
  };
  return fromRow(unwrap(await supabase.from("athletes").insert(row).select().single()));
}

/** Atualiza dados do atleta (ex.: novo peso). O consentimento não é alterado por aqui. */
export async function updateAthlete(id, changes) {
  validate(changes, { partial: true });
  const row = toRow(changes);
  if (!Object.keys(row).length) throw new DataError("Nenhuma alteração informada.");
  return fromRow(unwrap(await supabase.from("athletes").update(row).eq("id", id).select().single()));
}

/**
 * Apaga o atleta e, em cascata, todas as sessões, golpes e forças de referência
 * dele (direito ao apagamento, LGPD). Não há como desfazer.
 */
export async function deleteAthlete(id) {
  unwrap(await supabase.from("athletes").delete().eq("id", id));
  return { ok: true };
}
