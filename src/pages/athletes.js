/**
 * pages/athletes.js  |  Lista e cadastro de atletas (com consentimento LGPD).
 */

import { listAthletes, createAthlete, updateAthlete, deleteAthlete } from "../data/athletesRepo.js";
import { h, field, notice, parseNumber, formatNumber, withBusy } from "../ui.js";

/*
 * Textos de consentimento: MODELO INICIAL. Peça revisão jurídica antes de usar
 * com atletas reais (inclusive a base legal e o tratamento de menores).
 */
const CONSENT_ADULT =
  "Autorizo o uso das minhas imagens de treino para análise de desempenho e o armazenamento dos resultados " +
  "(velocidade e potência dos golpes). O vídeo não é guardado, só as medidas. Posso pedir a exclusão dos meus dados a qualquer momento.";
const CONSENT_MINOR =
  "Sou responsável legal pelo atleta (menor de 18 anos) e autorizo o uso das imagens de treino dele para análise de desempenho " +
  "e o armazenamento dos resultados (velocidade e potência dos golpes). O vídeo não é guardado, só as medidas. " +
  "Posso pedir a exclusão dos dados a qualquer momento.";

function ageFrom(dateStr) {
  if (!dateStr) return null;
  const born = new Date(dateStr);
  if (Number.isNaN(born.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - born.getFullYear();
  const beforeBirthday =
    now.getMonth() < born.getMonth() || (now.getMonth() === born.getMonth() && now.getDate() < born.getDate());
  if (beforeBirthday) age--;
  return age;
}

const STANCE_LABEL = { orthodox: "ortodoxo", southpaw: "canhoto" };

export async function render(container) {
  const listBox = h("div", { class: "athlete-list" });
  const status = h("div", { "aria-live": "polite" });

  /* ---------- lista ---------- */
  async function loadList() {
    listBox.replaceChildren(h("p", { class: "muted" }, "Carregando atletas..."));
    try {
      const athletes = await listAthletes();
      if (!athletes.length) {
        listBox.replaceChildren(
          h("p", { class: "empty" }, "Nenhum atleta ainda. Cadastre o primeiro no formulário.")
        );
        return;
      }
      listBox.replaceChildren(...athletes.map(row));
    } catch (err) {
      listBox.replaceChildren(notice(err.message, "error"));
    }
  }

  function row(a) {
    return h(
      "article",
      { class: "athlete" },
      h(
        "div",
        { class: "athlete-main" },
        h("h3", {}, a.name),
        h("p", { class: "muted" }, `${formatNumber(a.heightM * 100)} cm, ${formatNumber(a.massKg, 1)} kg, ${STANCE_LABEL[a.stance] ?? a.stance}`)
      ),
      h(
        "div",
        { class: "athlete-actions" },
        h("a", { class: "button primary", href: `#/analyze/${a.id}` }, "Analisar vídeo"),
        h("a", { class: "button", href: `#/dashboard/${a.id}` }, "Evolução"),
        h(
          "button",
          {
            type: "button",
            class: "link",
            onClick: async () => {
              const input = prompt(`Novo peso de ${a.name} (kg):`, String(a.massKg));
              if (input === null) return;
              const massKg = parseNumber(input);
              try {
                await updateAthlete(a.id, { massKg });
                status.replaceChildren(notice("Peso atualizado. As próximas sessões usam o novo valor.", "success"));
                loadList();
              } catch (err) {
                status.replaceChildren(notice(err.message, "error"));
              }
            },
          },
          "Atualizar peso"
        ),
        h(
          "button",
          {
            type: "button",
            class: "link danger",
            onClick: async () => {
              const ok = confirm(
                `Excluir ${a.name}?\n\nIsso apaga também todas as sessões e golpes dele. Não dá para desfazer.`
              );
              if (!ok) return;
              try {
                await deleteAthlete(a.id);
                status.replaceChildren(notice("Atleta e dados excluídos.", "success"));
                loadList();
              } catch (err) {
                status.replaceChildren(notice(err.message, "error"));
              }
            },
          },
          "Excluir"
        )
      )
    );
  }

  /* ---------- formulário ---------- */
  const name = h("input", { type: "text", required: true, maxlength: 120, autocomplete: "off" });
  const birthDate = h("input", { type: "date" });
  const sex = h(
    "select",
    { required: true },
    h("option", { value: "" }, "Selecione"),
    h("option", { value: "male" }, "Masculino"),
    h("option", { value: "female" }, "Feminino")
  );
  const heightCm = h("input", { type: "text", inputmode: "decimal", required: true, placeholder: "175" });
  const massKg = h("input", { type: "text", inputmode: "decimal", required: true, placeholder: "70,5" });
  const stance = h(
    "select",
    {},
    h("option", { value: "orthodox" }, "Ortodoxo (esquerda à frente)"),
    h("option", { value: "southpaw" }, "Canhoto (direita à frente)")
  );
  const consent = h("input", { type: "checkbox", required: true });
  const consentText = h("span", {}, CONSENT_ADULT);

  birthDate.addEventListener("change", () => {
    const age = ageFrom(birthDate.value);
    consentText.textContent = age !== null && age < 18 ? CONSENT_MINOR : CONSENT_ADULT;
  });

  const submit = h("button", { class: "primary", type: "submit" }, "Cadastrar atleta");

  const form = h(
    "form",
    {
      class: "stack panel",
      onSubmit: async (e) => {
        e.preventDefault();
        status.replaceChildren();
        await withBusy(submit, async () => {
          try {
            await createAthlete({
              name: name.value,
              birthDate: birthDate.value || null,
              sex: sex.value,
              heightM: parseNumber(heightCm.value) / 100,
              massKg: parseNumber(massKg.value),
              stance: stance.value,
              consentGiven: consent.checked,
            });
            form.reset();
            consentText.textContent = CONSENT_ADULT;
            status.replaceChildren(notice("Atleta cadastrado.", "success"));
            await loadList();
          } catch (err) {
            status.replaceChildren(notice(err.message, "error"));
          }
        });
      },
    },
    h("h2", {}, "Novo atleta"),
    field("Nome", name),
    field("Data de nascimento", birthDate, "Opcional. Se for menor de 18 anos, o termo muda para o responsável."),
    field("Sexo", sex, "Usado nas tabelas de massa dos segmentos do corpo."),
    field("Altura (cm)", heightCm),
    field("Peso (kg)", massKg),
    field("Base de luta", stance),
    h("label", { class: "check" }, consent, consentText),
    submit
  );

  container.replaceChildren(
    h(
      "div",
      { class: "athletes-layout" },
      h("section", {}, h("h1", {}, "Atletas"), status, listBox),
      form
    )
  );

  await loadList();
}
