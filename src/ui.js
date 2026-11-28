/**
 * ui.js
 * ---------------------------------------------------------------
 * Pequenos utilitários para montar a tela sem framework.
 *
 * h("button", { class: "primary", onClick: fn }, "Salvar")
 *
 * Os textos entram sempre como TEXTO (nunca como HTML), então nomes de atletas
 * e mensagens com caracteres especiais não podem injetar código na página.
 */

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === "class") el.className = value;
    else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "value" || key === "checked" || key === "disabled") {
      el[key] = value;
    } else if (value === true) el.setAttribute(key, "");
    else el.setAttribute(key, value);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** Campo de formulário: rótulo + controle (+ dica opcional). */
export function field(label, control, hint) {
  return h(
    "label",
    { class: "field" },
    h("span", { class: "field-label" }, label),
    control,
    hint ? h("span", { class: "field-hint" }, hint) : null
  );
}

/** Mensagem de aviso: type = "error" | "success" | "info". */
export function notice(text, type = "info") {
  return h("p", { class: `notice ${type}`, role: type === "error" ? "alert" : "status" }, text);
}

/** Converte "70,5" ou "70.5" em número. */
export function parseNumber(value) {
  return Number(String(value).trim().replace(",", "."));
}

/** Formata número com vírgula decimal (pt-BR). */
export function formatNumber(n, digits = 0) {
  return Number(n).toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Desativa um botão enquanto uma ação assíncrona roda. */
export async function withBusy(button, action) {
  button.disabled = true;
  try {
    return await action();
  } finally {
    button.disabled = false;
  }
}
