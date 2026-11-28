/**
 * pages/reset.js  |  Rota: #/reset
 * Tela para definir a nova senha, aberta quando o treinador chega pelo link do e-mail de
 * "Esqueci a senha". O main.js leva para cá ao receber o evento PASSWORD_RECOVERY do Supabase.
 */

import { updatePassword } from "../auth.js";
import { h, field, notice, withBusy } from "../ui.js";

export function render(container, { navigate }) {
  const message = h("div", { "aria-live": "polite" });
  const pass1 = h("input", { type: "password", autocomplete: "new-password", required: true, minlength: 8 });
  const pass2 = h("input", { type: "password", autocomplete: "new-password", required: true, minlength: 8 });
  const submit = h("button", { class: "primary", type: "submit" }, "Salvar nova senha");

  const form = h(
    "form",
    {
      class: "stack",
      onSubmit: async (e) => {
        e.preventDefault();
        message.replaceChildren();
        if (pass1.value !== pass2.value) {
          message.replaceChildren(notice("As duas senhas não são iguais.", "error"));
          return;
        }
        await withBusy(submit, async () => {
          try {
            await updatePassword(pass1.value);
            message.replaceChildren(notice("Senha alterada. Levando você para os atletas...", "success"));
            setTimeout(() => navigate("athletes"), 1200);
          } catch (err) {
            message.replaceChildren(notice(err.message, "error"));
          }
        });
      },
    },
    field("Nova senha", pass1, "Mínimo de 8 caracteres."),
    field("Repita a nova senha", pass2),
    submit
  );

  container.replaceChildren(
    h("section", { class: "login" }, h("h1", { class: "login-title" }, "Nova senha"), h("p", { class: "login-sub" }, "Defina a senha de acesso do treinador."), message, form)
  );
}
