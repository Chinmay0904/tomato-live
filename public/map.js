const $ = (s) => document.querySelector(s);
export const point = ([x, y]) => ({
  lat: 12.97 + (265 - y) / 13500,
  lng: 77.59 + (x - 450) / 13500,
});
export const xy = (p) => [
  (p.lng - 77.59) * 13500 + 450,
  265 - (p.lat - 12.97) * 13500,
];
export const shops = [
  [180, 335],
  [680, 360],
  [340, 123],
  [556, 392],
  [780, 204],
  [102, 175],
];
export const ends = [
  [715, 133],
  [249, 163],
  [582, 348],
  [357, 246],
  [223, 394],
  [501, 190],
];
export const starts = [
  [413, 253],
  [694, 370],
  [345, 117],
  [560, 400],
  [797, 220],
  [100, 172],
  [202, 91],
  [809, 389],
  [371, 418],
  [576, 82],
];
export const icon = (name) =>
  '<svg class="i" aria-hidden="true"><use href="/icons.svg#' +
  name +
  '"/></svg>';
function streetMap() {
  let seed = 34;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let s = "<defs>";
  for (let i = 0; i < 6; i++) {
    s +=
      '<pattern id="roads' +
      i +
      '" width="160" height="124" patternUnits="userSpaceOnUse" patternTransform="rotate(' +
      [-25, 32, 6, -10, 64, 17][i] +
      ')"><rect width="160" height="124" fill="#eeefec"/>';
    for (let x = 0; x < 160; x += 40)
      for (let y = 0; y < 124; y += 15.5) {
        s +=
          '<rect x="' +
          x +
          '" y="' +
          y +
          '" width="37" height="13" rx="2" fill="' +
          (random() > 0.96
            ? "#d2e9c8"
            : random() > 0.5
              ? "#e9e9e6"
              : "#eeedea") +
          '" stroke="#fff" stroke-width="2.6"/>';
      }
    s +=
      '<path d="M80 0V124M0 62H160" stroke="white" stroke-width="5"/></pattern>';
  }
  s +=
    '</defs><rect x="-900" y="-530" width="2700" height="1590" fill="url(#roads0)"/>';
  const zones = [
    "M-60 -10H369L330 143L218 250L-50 185Z",
    "M350 -40L606 -50L566 160L452 245L330 143Z",
    "M590 -15H980V174L735 208L563 161Z",
    "M-40 190L218 250L335 530H-40Z",
    "M218 250L330 143L452 245L550 530H330Z",
    "M452 245L563 161L735 208L625 337L550 530Z",
    "M735 208L970 162V580H550L625 337Z",
  ];
  zones.forEach(
    (d, i) => (s += '<path d="' + d + '" fill="url(#roads' + (i % 6) + ')"/>'),
  );
  s +=
    '<g fill="#bfe3bb"><path d="M365 164L393 153L444 155L459 195L429 224L411 218L385 238L353 205Z"/><path d="M260 389L299 367L348 390L354 437L297 461L255 432Z"/><path d="M60 3L167 28L131 88L89 102L39 62Z"/><path d="M698 267L720 234L777 243L781 282L711 307Z"/><path d="M522 28L580 8L600 45L550 74Z"/><path d="M780 440L860 403L887 490L806 488Z"/></g>';
  s +=
    '<g fill="#a8d8f5"><path d="M639 75Q610 76 623 93T616 114L623 141L641 129L659 135L675 99L668 77Z"/><path d="M826 330Q861 274 890 283L926 294V348L885 365L854 346Z"/><path d="M85 338L133 313L122 358L91 378Z"/><path d="M488 477Q510 448 519 480L543 512L504 528Z"/></g>';
  const roads = [
    "M-50 199L111 211L218 250L290 246L405 256L520 238L578 213L734 208L960 158",
    "M-5 60L137 114L231 180L330 143L410 102L583 81L780 55L946 59",
    "M80 -50L119 75L111 211L138 268L183 336L202 420L173 554",
    "M230 -20L266 86L330 143L354 205L405 256L445 326L544 392L566 551",
    "M367 -42L330 143L218 250L182 336L57 412L0 448",
    "M468 -50L479 91L452 160L452 245L478 305L475 438L442 544",
    "M606 -22L578 103L563 161L578 213L622 337L693 448L694 550",
    "M785 -35L750 59L734 208L687 285L622 337L545 392L359 359L277 345L181 335",
    "M-10 300L88 264L218 250L277 345L361 525",
    "M452 245L563 161L606 155L715 133L931 95",
    "M332 546L398 427L445 326L622 337L729 381L943 436",
    "M-40 490L204 421L398 427L475 438L568 461L786 503",
    "M956 521L806 376L819 298L863 219L844 99L812 -40",
    "M-5 154L111 211L231 180L290 246L359 359L398 427",
    "M583 81L694 36L750 59L844 99",
    "M715 133L734 208L820 298L956 241",
  ];
  for (const [color, width] of [
    ["#dbdedb", 10],
    ["#fff", 8],
  ])
    s +=
      '<path d="' +
      roads.join(" ") +
      '" stroke="' +
      color +
      '" stroke-width="' +
      width +
      '" fill="none" stroke-linejoin="round"/>';
  s +=
    '<path d="' +
    roads.slice(0, 2).concat(roads[7], roads[10]).join(" ") +
    '" stroke="#ffde99" stroke-width="4" fill="none"/>';
  for (const [x, y, n] of [
    [195, 150, "MALLESHWARAM"],
    [380, 68, "VASANTH NAGAR"],
    [510, 140, "SHIVAJI NAGAR"],
    [820, 100, "ULSOOR"],
    [764, 283, "INDIRANAGAR"],
    [89, 263, "RAJAJINAGAR"],
    [274, 306, "CHICKPETE"],
    [472, 310, "RICHMOND TOWN"],
    [661, 441, "KORAMANGALA"],
    [405, 481, "JAYANAGAR"],
    [110, 416, "BASAVANAGUDI"],
    [408, 192, "Cubbon Park"],
    [303, 414, "Lalbagh"],
    [646, 112, "Ulsoor Lake"],
  ]) {
    s +=
      '<text x="' +
      x +
      '" y="' +
      y +
      '" font-size="' +
      (n.includes("Park") || n === "Lalbagh" ? 13 : 12) +
      '" text-anchor="middle" font-weight="700" fill="' +
      (n.includes("Lake")
        ? "#3985b5"
        : n === n.toUpperCase()
          ? "#717a82"
          : "#4a8e58") +
      '" letter-spacing=".9" stroke="#ffffff99" stroke-width="2.5" paint-order="stroke">' +
      n +
      "</text>";
  }
  return s;
}
const stage = $("#stage");
stage.innerHTML =
  '<svg viewBox="0 0 900 530" preserveAspectRatio="none">' +
  streetMap() +
  '<g id="path"></g></svg><div id="pins"></div>';
export function route(start, end) {
  if (start[0] === 180 && end[0] === 715)
    return [
      start,
      [218, 250],
      [290, 246],
      [405, 256],
      [452, 245],
      [563, 161],
      [606, 155],
      end,
    ];
  return [
    start,
    [start[0] + (end[0] - start[0]) * 0.34, start[1] - 14],
    [(end[0] + start[0]) / 2, (end[1] + start[1]) / 2],
    [end[0] - 10, end[1] + 34],
    end,
  ];
}
function marker(p, kind, label, css, id) {
  return (
    '<button aria-label="' +
    label +
    '" data-id="' +
    id +
    '" class="marker ' +
    css +
    '" style="left:' +
    p[0] / 9 +
    "%;top:" +
    p[1] / 5.3 +
    '%">' +
    icon(kind) +
    "</button>"
  );
}
let routeId;
export function draw(o, riders) {
  const pins = $("#pins");
  if (routeId !== o.id) {
    routeId = o.id;
    const pickup = xy(o.pickup).map(Math.round),
      end = xy(o.delivery_location).map(Math.round);
    const points = route(pickup, end).join(" ");
    $("#path").innerHTML =
      '<polyline points="' +
      points +
      '" fill="none" stroke="white" stroke-width="10" stroke-linejoin="round"/><polyline points="' +
      points +
      '" fill="none" stroke="#f44132" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>';
    pins.innerHTML =
      marker(pickup, "store", "Restaurant", "pin", "shop") +
      marker(end, "house", "Customer", "pin end", "home") +
      riders
        .map((r, i) =>
          marker(
            r.id === o.rider_id && o.rider_location
              ? xy(o.rider_location)
              : r.p,
            "bike",
            r.name,
            r.id === o.rider_id ? "selected" : "",
            i,
          ),
        )
        .join("");
  }
  riders.forEach((r, i) => {
    const marker = pins.children[i + 2];
    const assigned = o.rider_id === r.id && !!o.rider_location;
    const p = assigned ? xy(o.rider_location) : r.p;
    marker.style.left = p[0] / 9 + "%";
    marker.style.top = p[1] / 5.3 + "%";
    marker.classList.toggle("selected", assigned);
    const offline = assigned
      ? !o.rider_location.online
      : Date.now() - r.ack >= 60000;
    marker.classList.toggle("stale", offline);
    marker.title = r.name + (offline ? " · Last known position" : "");
  });
  $("#path").style.opacity = ["CANCELLED", "DELIVERED"].includes(o.status)
    ? ".25"
    : "1";
}
let scale = 1,
  x = 0,
  y = 0,
  drag;
function zoom(delta) {
  scale = Math.min(3, Math.max(1, scale + delta));
  const dx = ((stage.clientWidth / scale) * (scale - 1)) / 2,
    dy = ((stage.clientHeight / scale) * (scale - 1)) / 2;
  x = Math.max(-dx, Math.min(dx, x));
  y = Math.max(-dy, Math.min(dy, y));
  stage.style.transform =
    "scale(" + scale + ") translate(" + x + "px," + y + "px)";
}
$("#plus").onclick = () => zoom(0.35);
$("#minus").onclick = () => zoom(-0.35);
$("#center").onclick = () => zoom(-3);
$("#expand").onclick = () => {
  const full = $("#fleet").classList.toggle("full");
  $("#expand").setAttribute(
    "aria-label",
    full ? "Exit expanded map" : "Expand map",
  );
  $("#expand").innerHTML = icon(full ? "x" : "maximize-2");
  zoom(-3);
};
document.addEventListener("keydown", (e) => {
  if (
    e.key === "Escape" &&
    !$("dialog").open &&
    $("#fleet").classList.contains("full")
  )
    $("#expand").click();
});
stage.onpointerdown = (e) => {
  if (e.target.closest("button")) return;
  stage.setPointerCapture(e.pointerId);
  drag = [e.clientX, e.clientY, x, y];
};
stage.onpointermove = (e) => {
  if (!drag) return;
  x = drag[2] + (e.clientX - drag[0]) / scale;
  y = drag[3] + (e.clientY - drag[1]) / scale;
  zoom(0);
};
stage.onlostpointercapture = () => (drag = null);
