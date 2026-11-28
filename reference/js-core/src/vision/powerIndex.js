/**
 * powerIndex.js
 * ---------------------------------------------------------------
 * Converte a VELOCIDADE medida de cada golpe em índices de potência,
 * usando a massa do atleta e tabelas antropométricas.
 *
 * ⚠ LEIA ANTES DE USAR
 * Vídeo comum mede movimento, não impacto. Por isso este módulo entrega:
 *
 *   • momentum (kg·m/s)      = massa efetiva × velocidade de pico
 *   • energia cinética (J)   = ½ × massa efetiva × velocidade²
 *   • potência média (W)     = energia / tempo de aceleração
 *   • força de aceleração (N)= massa efetiva × aceleração de pico do segmento
 *
 * Esses números são ÍNDICES do golpe, bons para comparar o mesmo atleta ao
 * longo do tempo e atletas entre si. A "força de aceleração" NÃO é a força de
 * impacto: a força de impacto depende do tempo de contato e da rigidez do alvo,
 * que o vídeo não enxerga.
 *
 * Para obter uma ESTIMATIVA de força de impacto em Newtons, é preciso calibrar:
 * medir a força real (saco instrumentado, célula de carga) em alguns golpes,
 * e ajustar um modelo com fitImpactModels(). Só depois disso predictImpactForce()
 * faz sentido, e só dentro da faixa de golpes usada na calibração.
 *
 * Uso:
 *   import { addPowerMetrics } from "./powerIndex.js";
 *
 *   const athlete = { massKg: 74, sex: "male" };
 *   const strikes = addPowerMetrics(result.strikes, athlete);
 *   strikes[0].power.momentum;   // kg·m/s
 */

/* ------------------------------------------------------------------ */
/* Tabela antropométrica                                               */
/* ------------------------------------------------------------------ */

/**
 * Fração da massa corporal de cada segmento (de Leva, 1996, ajuste das
 * tabelas de Zatsiorsky). Valores por lado do corpo.
 */
export const ANTHROPOMETRY = {
  male: {
    upperArm: 0.0271,
    forearm: 0.0162,
    hand: 0.0061,
    thigh: 0.1416,
    shank: 0.0433,
    foot: 0.0137,
  },
  female: {
    upperArm: 0.0255,
    forearm: 0.0138,
    hand: 0.0056,
    thigh: 0.1478,
    shank: 0.0481,
    foot: 0.0129,
  },
};

/**
 * Peso de cada segmento na "massa efetiva" do golpe. Segmentos mais distantes
 * do ponto medido (punho/tornozelo/joelho) andam mais devagar e contribuem
 * menos para a energia, por isso entram com peso menor que 1.
 *
 * ⚠ São coeficientes INICIAIS (aproximações razoáveis, não valores medidos).
 * Ajuste-os na validação com sensor, se os resultados indicarem. Podem ser
 * sobrescritos em computePowerMetrics(..., { weights }).
 */
export const EFFECTIVE_MASS_WEIGHTS = {
  hand: { hand: 1.0, forearm: 0.8, upperArm: 0.4 }, // socos
  foot: { foot: 1.0, shank: 0.8, thigh: 0.4 }, // chutes
  knee: { thigh: 1.0, shank: 0.7, foot: 0.7 }, // joelhadas
};

/* ------------------------------------------------------------------ */
/* Índices por golpe                                                   */
/* ------------------------------------------------------------------ */

function validateAthlete(athlete) {
  if (!athlete || !(athlete.massKg >= 30 && athlete.massKg <= 200)) {
    throw new Error("Informe athlete.massKg em kg (entre 30 e 200)");
  }
  if (!ANTHROPOMETRY[athlete.sex]) {
    throw new Error('athlete.sex deve ser "male" ou "female"');
  }
}

/**
 * Massa efetiva (kg) do segmento que golpeia.
 * @param {"hand"|"foot"|"knee"} group  vem de strike.group
 * @param {{ massKg:number, sex:"male"|"female" }} athlete
 * @param {object} [weights]  sobrescreve EFFECTIVE_MASS_WEIGHTS
 */
export function effectiveMass(group, athlete, weights = EFFECTIVE_MASS_WEIGHTS) {
  validateAthlete(athlete);
  const w = weights[group];
  if (!w) throw new Error(`Grupo de golpe desconhecido: ${group}`);
  const table = ANTHROPOMETRY[athlete.sex];
  let m = 0;
  for (const [segment, factor] of Object.entries(w)) {
    m += table[segment] * athlete.massKg * factor;
  }
  return m;
}

/**
 * Calcula os índices de um golpe (saída do strikeDetector).
 * @returns {{
 *   effectiveMassKg:number, momentum:number, kineticEnergyJ:number,
 *   meanPowerW:number, accelForceN:number, momentumPerKg:number,
 * }}
 */
export function computePowerMetrics(strike, athlete, opts = {}) {
  validateAthlete(athlete);
  const m = effectiveMass(strike.group, athlete, opts.weights);
  const v = strike.peakSpeed;
  const energy = 0.5 * m * v * v;
  const tAccel = strike.timeToPeakMs / 1000;

  return {
    effectiveMassKg: m,
    momentum: m * v,
    kineticEnergyJ: energy,
    meanPowerW: tAccel > 0 ? energy / tAccel : NaN,
    accelForceN: m * strike.peakAccel,
    momentumPerKg: (m * v) / athlete.massKg, // permite comparar atletas de pesos diferentes
  };
}

/**
 * Acrescenta `power` a cada golpe, sem alterar os objetos originais.
 * @param {object[]} strikes  result.strikes do detectStrikes
 */
export function addPowerMetrics(strikes, athlete, opts = {}) {
  return strikes.map((s) => ({ ...s, power: computePowerMetrics(s, athlete, opts) }));
}

/**
 * Resumo por tipo de golpe (para o dashboard): quantidade, médias e máximos.
 * Ignora falsos positivos marcados na revisão e golpes com flags de baixa
 * confiabilidade (a menos que includeFlagged seja true). Usa o tipo corrigido
 * manualmente (manualType) quando existir.
 */
export function summarizeByType(strikes, { includeFlagged = false } = {}) {
  const groups = {};
  for (const s of strikes) {
    if (s.falsePositive) continue;
    if (!includeFlagged && s.flags?.length) continue;
    (groups[s.manualType ?? s.type] ??= []).push(s);
  }
  const out = {};
  for (const [type, list] of Object.entries(groups)) {
    const mean = (f) => list.reduce((a, s) => a + f(s), 0) / list.length;
    const max = (f) => Math.max(...list.map(f));
    out[type] = {
      count: list.length,
      meanPeakSpeed: mean((s) => s.peakSpeed),
      maxPeakSpeed: max((s) => s.peakSpeed),
      meanMomentum: hasPower(list) ? mean((s) => s.power.momentum) : NaN,
      maxMomentum: hasPower(list) ? max((s) => s.power.momentum) : NaN,
      meanEnergyJ: hasPower(list) ? mean((s) => s.power.kineticEnergyJ) : NaN,
    };
  }
  return out;
}
const hasPower = (list) => list.every((s) => s.power); // true se addPowerMetrics já foi aplicado

/* ------------------------------------------------------------------ */
/* Calibração com sensor: estimativa de força de impacto               */
/* ------------------------------------------------------------------ */

/**
 * Ajusta, por regressão em escala log-log, a relação
 *      força_impacto = a × momentum^b
 * a partir de golpes cuja força real foi medida por um sensor.
 *
 * @param {Array<{ type:string, momentum:number, forceN:number }>} samples
 *        momentum vem de computePowerMetrics; forceN é o PICO medido no sensor.
 * @param {{ minSamples?: number }} [opts]  mínimo de golpes por modelo (padrão 8)
 * @returns {{ global: object|null, byType: Record<string, object> }}
 *   Cada modelo: { a, b, n, r2, sigmaLog, momentumRange:[min,max] }
 */
export function fitImpactModels(samples, { minSamples = 8 } = {}) {
  const clean = samples.filter(
    (s) => s.momentum > 0 && s.forceN > 0 && Number.isFinite(s.momentum) && Number.isFinite(s.forceN)
  );

  const fit = (list) => {
    if (list.length < minSamples) return null;
    const x = list.map((s) => Math.log(s.momentum));
    const y = list.map((s) => Math.log(s.forceN));
    const n = list.length;
    const mx = x.reduce((p, c) => p + c, 0) / n;
    const my = y.reduce((p, c) => p + c, 0) / n;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (let i = 0; i < n; i++) {
      sxx += (x[i] - mx) ** 2;
      sxy += (x[i] - mx) * (y[i] - my);
      syy += (y[i] - my) ** 2;
    }
    if (sxx < 1e-9) return null; // sem variação de momentum: modelo indefinido
    const b = sxy / sxx;
    const lnA = my - b * mx;
    let sse = 0;
    for (let i = 0; i < n; i++) sse += (y[i] - (lnA + b * x[i])) ** 2;
    const sigmaLog = n > 2 ? Math.sqrt(sse / (n - 2)) : NaN;
    const moms = list.map((s) => s.momentum);
    return {
      a: Math.exp(lnA),
      b,
      n,
      r2: syy > 0 ? 1 - sse / syy : NaN,
      sigmaLog,
      momentumRange: [Math.min(...moms), Math.max(...moms)],
    };
  };

  const byType = {};
  const types = [...new Set(clean.map((s) => s.type))];
  for (const t of types) {
    const m = fit(clean.filter((s) => s.type === t));
    if (m) byType[t] = m;
  }
  return { global: fit(clean), byType };
}

/**
 * Estima a força de impacto (N) de um golpe a partir do modelo calibrado.
 * Usa o modelo do tipo de golpe, se existir; senão o global.
 *
 * @param {{global:object|null, byType:object}} models  retorno de fitImpactModels
 * @param {object} strike  golpe com `power` (use addPowerMetrics antes)
 * @returns {{ forceN:number, lowN:number, highN:number, model:string, warnings:string[] } | null}
 *   lowN/highN: faixa aproximada de 95% (erro típico do modelo, em escala log).
 */
export function predictImpactForce(models, strike) {
  if (!strike.power) throw new Error("Aplique addPowerMetrics() antes de predictImpactForce()");
  const typeModel = models.byType[strike.type];
  const model = typeModel ?? models.global;
  if (!model) return null;

  const p = strike.power.momentum;
  const forceN = model.a * Math.pow(p, model.b);
  const spread = Number.isFinite(model.sigmaLog) ? Math.exp(1.96 * model.sigmaLog) : NaN;

  const warnings = [];
  const [lo, hi] = model.momentumRange;
  if (p < lo * 0.8 || p > hi * 1.2) {
    warnings.push("Golpe fora da faixa usada na calibração: estimativa extrapolada, pouco confiável.");
  }
  if (!typeModel) {
    warnings.push(`Sem modelo específico para "${strike.type}": usado o modelo geral.`);
  }
  if (model.r2 < 0.5) {
    warnings.push("Modelo com ajuste fraco (R² < 0,5): trate o valor apenas como ordem de grandeza.");
  }

  return {
    forceN,
    lowN: forceN / spread,
    highN: forceN * spread,
    model: typeModel ? strike.type : "global",
    warnings,
  };
}
