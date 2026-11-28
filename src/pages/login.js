/**
 * pages/login.js  |  Entrar e criar conta do treinador.
 * Depois do login, o main.js leva automaticamente para a lista de atletas.
 */

import { signIn, signUp, requestPasswordReset } from "../auth.js";
import { h, field, notice, withBusy } from "../ui.js";

export function render(container) {
  let mode = "signin"; // "signin" | "signup"
  let message = null;

  const draw = () => {
    const isSignup = mode === "signup";

    const name = h("input", { type: "text", autocomplete: "name", required: isSignup });
    const email = h("input", { type: "email", autocomplete: "email", required: true });
    const password = h("input", {
      type: "password",
      autocomplete: isSignup ? "new-password" : "current-password",
      required: true,
      minlength: 8,
    });
    const submit = h("button", { class: "primary", type: "submit" }, isSignup ? "Criar conta" : "Entrar");

    const form = h(
      "form",
      {
        class: "stack",
        onSubmit: async (e) => {
          e.preventDefault();
          message = null;
          await withBusy(submit, async () => {
            try {
              if (isSignup) {
                const res = await signUp(email.value, password.value, { name: name.value });
                if (res.needsEmailConfirmation) {
                  mode = "signin";
                  message = notice("Conta criada. Abra o e-mail que enviamos e clique no link de confirmação para entrar.", "success");
                }
              } else {
                await signIn(email.value, password.value);
                return; // o main.js redireciona
              }
            } catch (err) {
              message = notice(err.message, "error");
            }
            draw();
          });
        },
      },
      isSignup ? field("Nome", name) : null,
      field("E-mail", email),
      field("Senha", password, isSignup ? "Mínimo de 8 caracteres." : null),
      submit
    );

    const reset = h(
      "button",
      {
        class: "link",
        type: "button",
        onClick: async () => {
          try {
            await requestPasswordReset(email.value);
            message = notice("Enviamos um e-mail para você criar uma nova senha.", "success");
          } catch (err) {
            message = notice(err.message, "error");
          }
          draw();
        },
      },
      "Esqueci a senha"
    );

    const toggle = h(
      "button",
      {
        class: "link",
        type: "button",
        onClick: () => {
          mode = isSignup ? "signin" : "signup";
          message = null;
          draw();
        },
      },
      isSignup ? "Já tenho conta" : "Criar conta de treinador"
    );

    container.replaceChildren(
      h(
        "section",
        { class: "login" },
        h("h1", { class: "login-title" }, "Muay Thai Metrics"),
        h("p", { class: "login-sub" }, "Velocidade e potência dos golpes, medidas pelo vídeo do treino."),
        message,
        form,
        h("div", { class: "row-links" }, toggle, isSignup ? null : reset)
      )
    );
  };

  draw();
}
