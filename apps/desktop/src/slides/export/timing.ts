import type { Shapes } from "./shapes";
import type { SlideModel } from "./model";

/** The deck's own motion as PowerPoint's transitions and click animations. */
const P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const either = (needs: string, uri: string, choice: string, fallback: string) =>
  `<mc:AlternateContent xmlns:mc="${MC}"><mc:Choice xmlns:${needs}="${uri}" Requires="${needs}">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;

export function transitionXml(kind: SlideModel["transition"]) {
  if (kind === "none") return "";
  if (kind === "morph") {
    return either("p159", "http://schemas.microsoft.com/office/powerpoint/2015/09/main",
      `<p:transition spd="slow" xmlns:p14="${P14}" p14:dur="650"><p159:morph option="byObject"/></p:transition>`, '<p:transition spd="slow"><p:fade/></p:transition>');
  }
  const [inside, length] = kind === "push" ? ['<p:push dir="l"/>', 500] : ["<p:fade/>", 350];
  return either("p14", P14, `<p:transition spd="med" p14:dur="${length}">${inside}</p:transition>`, `<p:transition spd="med">${inside}</p:transition>`);
}

type Moving = Shapes["moving"][number];
/** Each entrance goes by the name of PowerPoint's own that comes closest, so that it can be changed there. */
const PRESETS: Record<string, { id: number; subtype: number }> = { fade: { id: 10, subtype: 0 }, rise: { id: 42, subtype: 0 }, left: { id: 2, subtype: 8 }, right: { id: 2, subtype: 2 }, zoom: { id: 53, subtype: 16 } };
const LENGTH = 400;

export function timingXml(moving: Moving[], playing: Shapes["playing"] = []) {
  if (!moving.length && !playing.length) return "";
  let last = 2;
  const id = () => ++last;
  const target = ({ id: shape, paragraph }: Moving) => `<p:tgtEl><p:spTgt spid="${shape}"${paragraph === null ? "/>" : `><p:txEl><p:pRg st="${paragraph}" end="${paragraph}"/></p:txEl></p:spTgt>`}</p:tgtEl>`;
  const change = (one: Moving, name: string, from: string, to: string) =>
    `<p:anim calcmode="lin" valueType="num"><p:cBhvr><p:cTn id="${id()}" dur="${LENGTH}" decel="100000" fill="hold"/>${target(one)}<p:attrNameLst><p:attrName>${name}</p:attrName></p:attrNameLst></p:cBhvr>`
    + `<p:tavLst><p:tav tm="0"><p:val><p:strVal val="${from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="${to}"/></p:val></p:tav></p:tavLst></p:anim>`;
  const effect = (one: Moving, first: boolean) => {
    const { enter } = one.step;
    const preset = PRESETS[enter] ?? PRESETS.fade!;
    const own = id();
    const seen = `<p:set><p:cBhvr><p:cTn id="${id()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>${target(one)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`;
    // The same distances as in the app: 40 pixels up, 60 from the side.
    const moves = enter === "rise" ? change(one, "ppt_x", "#ppt_x", "#ppt_x") + change(one, "ppt_y", "#ppt_y+.0556", "#ppt_y")
      : enter === "left" || enter === "right" ? change(one, "ppt_x", `#ppt_x${enter === "left" ? "-" : "+"}.0469`, "#ppt_x") + change(one, "ppt_y", "#ppt_y", "#ppt_y")
        : enter === "zoom" ? change(one, "ppt_w", "#ppt_w*.85", "#ppt_w") + change(one, "ppt_h", "#ppt_h*.85", "#ppt_h") : "";
    const fade = `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${id()}" dur="${LENGTH}"/>${target(one)}</p:cBhvr></p:animEffect>`;
    return `<p:par><p:cTn id="${own}" presetID="${preset.id}" presetClass="entr" presetSubtype="${preset.subtype}" fill="hold"${one.kind === "other" ? "" : ' grpId="0"'} nodeType="${first ? "clickEffect" : "withEffect"}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${seen}${moves}${fade}</p:childTnLst></p:cTn></p:par>`;
  };
  const starts = (film: Shapes["playing"][number], how: string) =>
    `<p:par><p:cTn id="${id()}" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="${how}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="${id()}" dur="${film.film.milliseconds || 1}" fill="hold"/><p:tgtEl><p:spTgt spid="${film.id}"/></p:tgtEl></p:cBhvr></p:cmd></p:childTnLst></p:cTn></p:par>`;
  const orders = new Set([...moving.map(({ step }) => step.order), ...playing.map(({ order }) => order)]);
  const clicks = [...orders].sort((a, b) => a - b).map((order) => {
    const [outer, inner] = [id(), id()];
    // What has no step of its own plays as soon as the slide is there.
    const own = order ? moving.filter(({ step }) => step.order === order) : [];
    const effects = own.map((one, index) => effect(one, index === 0)).join("")
      + playing.filter((film) => film.order === order).map((film, index) => starts(film, own.length + index ? "withEffect" : order ? "clickEffect" : "afterEffect")).join("");
    return `<p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>${order ? "" : '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>'}</p:stCondLst><p:childTnLst><p:par><p:cTn id="${inner}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${effects}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
  }).join("");
  const built = new Map(moving.filter(({ kind }) => kind !== "other").map((one) => [one.id, one]));
  const builds = [...built.values()].map((one) => `<p:bldP spid="${one.id}" grpId="0"${one.paragraph !== null ? ' build="p"' : ""}${one.background || one.kind === "shape" ? ' animBg="1"' : ""}/>`).join("");
  const films = playing.map(({ id: shape, film, loud, again }) => {
    const kind = film.video ? "video" : "audio";
    return `<p:${kind}><p:cMediaNode vol="80000"${loud ? "" : ' mute="1"'}><p:cTn id="${id()}" ${again ? 'repeatCount="indefinite" ' : ""}fill="hold" display="0"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${shape}"/></p:tgtEl></p:cMediaNode></p:${kind}>`;
  }).join("");
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${clicks}</p:childTnLst></p:cTn>`
    + `<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>${films}</p:childTnLst></p:cTn></p:par></p:tnLst>${builds ? `<p:bldLst>${builds}</p:bldLst>` : ""}</p:timing>`;
}
