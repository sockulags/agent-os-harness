import { themes, type Deck, type Slide } from "./model";

export function numberLabel(index: number, count: number) {
  return [index + 1, count].map(n => String(n).padStart(2, "0")).join(" / ");
}

// A shared 1600 × 900 coordinate system for the editor, thumbnails and PowerPoint.
export function design(theme: Deck["theme"], slide: Slide) {
  const [ink, accent, paper] = themes[theme];
  const cover = slide.layout === "Cover";
  const light = slide.layout === "Content";
  const background = cover ? ink : light ? paper : accent;
  const color = cover ? paper : ink;
  const art = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
    <rect width="1600" height="900" fill="${background}"/>
    <g transform="${cover ? "" : "translate(0 200) scale(1 .8)"}">
      ${cover ? `<circle cx="1280" cy="248" r="115" fill="${accent}"/>` : ""}
      <path fill="${cover ? accent : ink}" opacity="${cover ? .88 : .12}"
        d="M0 801Q270 824 475 785T772 729C897 711 849 643 1000 619S1038 547 1190 534S1442 374 1600 362V900H0Z"/>
      <path fill="${ink}" opacity=".36" d="M307 823C607 808 617 740 782 726S950 628 1165 611S1439 468 1600 481V900H307Z"/>
      <path fill="${accent}" d="M0 805Q280 820 441 794C633 770 857 817 1076 784S1375 780 1600 759V900H0Z"/>
      <path fill="${paper}" opacity=".55" d="M1600 777C1347 772 1111 808 1252 828S1570 849 1314 900H1600Z"/>
      <path fill="${ink}" d="M1600 563C1489 611 1464 630 1375 642S1306 686 1253 694S1225 778 1139 794C1131 816 1396 786 1493 900H1600Z"/>
      <path fill="${ink}" d="M883 817Q911 795 941 817ZM957 810C987 766 1003 809 1034 762Q1044 749 1086 799Z"/>
    </g></svg>`;
  return { color, background, art: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(art),
    width: cover ? 64 : 88, titleSize: cover ? 8.4 : light ? 5 : 7, bodySize: light ? 3.1 : 2.85 };
}
