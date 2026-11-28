/**
 * main.js
 * ---------------------------------------------------------------
 * Ponto de entrada: roteamento simples por "#/rota" e proteção de login.
 *
 * Rotas:  #/login   #/athletes   #/analyze/<id>   #/dashboard/<id>
 * Cada página é um módulo que exporta render(container, { user, params, navigate })
 * e pode devolver uma função de limpeza.
 */

import "./styles.css";
import { onAuthChange, signOut } from "./auth.js";
import { h } from "./ui.js";
import * as loginPage from "./pages/login.js";
import * as athletesPage from "./pages/athletes.js";
import * as analyzePage from "./pages/analyze.js";
import * as dashboardPage from "./pages/dashboard.js";

const routes = {
  login: loginPage,
  athletes: athletesPage,
  analyze: analyzePage,
  dashboard: dashboardPage,
};

const app = document.getElementById("app");
let user; // undefined = ainda carregando | null = deslogado | objeto = logado
let cleanup = null;

function currentRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  return { name: parts[0] || "athletes", params: parts.slice(1) };
}

function navigate(path) {
  location.hash = `#/${path}`;
}

function header() {
  return h(
    "header",
    { class: "topbar" },
    h("a", { class: "brand", href: "#/athletes" }, "Muay Thai Metrics"),
    h(
      "div",
      { class: "topbar-right" },
      h("span", { class: "user" }, user.email),
      h(
        "button",
        {
          class: "link",
          type: "button",
          onClick: async () => {
            try {
              await signOut();
            } catch (err) {
              alert(err.message);
            }
          },
        },
        "Sair"
      )
    )
  );
}

async function render() {
  if (user === undefined) {
    app.replaceChildren(h("p", { class: "loading" }, "Carregando..."));
    return;
  }
  const { name, params } = currentRoute();

  if (!user && name !== "login") return navigate("login");
  if (user && name === "login") return navigate("athletes");

  cleanup?.();
  cleanup = null;

  const main = h("main", { class: "page" });
  app.replaceChildren(...(user ? [header()] : []), main);

  const page = routes[name];
  if (!page) {
    main.append(h("p", {}, "Esta tela ainda não existe."), h("a", { href: "#/athletes" }, "Voltar para os atletas"));
    return;
  }
  try {
    cleanup = (await page.render(main, { user, params, navigate })) ?? null;
  } catch (err) {
    main.replaceChildren(h("p", { class: "notice error", role: "alert" }, err.message || "Erro ao abrir a tela."));
  }
}

onAuthChange((nextUser) => {
  const changed = user === undefined || (user?.id ?? null) !== (nextUser?.id ?? null);
  user = nextUser;
  if (changed) render(); // renovação de token não redesenha a tela
});

window.addEventListener("hashchange", render);
render();
