import { point, starts, shops, ends, icon, draw, route } from "./map.js";
const $ = (s) => document.querySelector(s);
document
  .querySelectorAll("[data-i]")
  .forEach((i) => (i.outerHTML = icon(i.dataset.i)));
const names = [
  "Arjun Rao",
  "Ananya Patel",
  "Kabir Singh",
  "Dev Kumar",
  "Ravi Shah",
  "Isha Roy",
  "Maya Nair",
  "Rohan Das",
  "Aman Khan",
  "Vikram Joshi",
];
const food = [
  ["Pizza Palace", "🍕", "#fff1db"],
  ["Burger House", "🍔", "#ffeee0"],
  ["Biryani Blues", "🍛", "#fff2d6"],
  ["Sushi Station", "🍣", "#ffebe9"],
  ["The Green Bowl", "🥗", "#e8f6ea"],
  ["Taco Town", "🌮", "#fff2d6"],
];
const areas = [
  "Ulsoor",
  "Seshadripuram",
  "Adugodi",
  "Chickpete",
  "Basavanagudi",
  "Shivaji Nagar",
];
const labels = {
  PLACED: "Placed",
  ACCEPTED: "Preparing",
  READY: "Ready",
  PICKED_UP: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
let orders = [],
  riders = [],
  customer,
  restaurants,
  current,
  paused = false,
  filter = "",
  busy = false,
  tracking,
  toastTimer,
  ready = false;
const tab = () =>
  ["orders", "riders"].includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : "dispatch";
const live = (o) => !["CANCELLED", "DELIVERED"].includes(o.status);
const rider = (o) => riders.find((r) => r.id === o.rider_id);
const eta = (o) =>
  o.eta_seconds == null
    ? "—"
    : Math.max(1, Math.ceil(o.eta_seconds / 60)) + " min";
function leg(o) {
  if (!live(o)) return "Tracking ended";
  if (o.rider_location?.online === false) return "GPS offline · ETA paused";
  if (o.distance_to_stop_m == null)
    return o.status === "READY" ? "Waiting for a rider" : labels[o.status];
  const meters = o.distance_to_stop_m;
  const range =
    meters < 100
      ? "<100 m"
      : meters < 1000
        ? meters + " m"
        : (meters / 1000).toFixed(1) + " km";
  return range + " to " + (o.next_stop === "PICKUP" ? "pickup" : "drop-off");
}
function notice(text) {
  $("#toast").textContent = text;
  $("#toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").hidden = true), 3500);
}
function error(e) {
  console.error(e);
  notice(e.message);
}
function modal(title, body) {
  $("#modalTitle").textContent = title;
  $("#content").innerHTML = body;
  $("dialog").showModal();
}
$("#close").onclick = () => $("dialog").close();
function clock() {
  $("#clock").textContent =
    new Date()
      .toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
      })
      .toUpperCase() + " IST";
}
clock();
setInterval(clock, 1000);
async function api(path, actor, body, headers = {}) {
  const res = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(actor ? { Authorization: "Bearer " + actor.token } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error.message);
  return data;
}
const online = (r) => Date.now() - r.ack < 60000;
async function ping(r) {
  await api("riders/" + r.id + "/location", r, point(r.p));
  r.ack = Date.now();
}
async function change(o, status) {
  const actor =
    status === "CANCELLED"
      ? customer
      : ["PICKED_UP", "DELIVERED"].includes(status)
        ? rider(o)
        : restaurants[o.shop];
  Object.assign(o, await api("orders/" + o.id + "/status", actor, { status }));
}
async function create(shop, area, total) {
  const o = await api(
    "orders",
    customer,
    {
      restaurant_id: restaurants[shop].id,
      delivery_location: point(ends[area]),
      total,
    },
    { "Idempotency-Key": crypto.getRandomValues(new Uint32Array(4)).join("-") },
  );
  Object.assign(o, { shop, area, num: 1048 + orders.length });
  await api("demo/" + o.id + "/pay", customer, {});
  await change(o, "ACCEPTED");
  orders.push(o);
  sample();
  return o;
}
async function accept(r) {
  const path = "riders/" + r.id + "/offers";
  for (const f of (await api(path, r)).offers) {
    const o = orders.find((x) => x.id === f.order_id);
    if (!o) continue;
    Object.assign(o, await api(path + "/" + f.offer_id + "/accept", r, {}));
  }
}
async function assign(o) {
  await change(o, "READY");
  for (let i = 0; i < 20 && !o.rider_id; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await Promise.all(riders.filter(online).map(accept));
  }
  if (!o.rider_id)
    throw Error("Waiting for dispatch worker. Refresh to retry.");
  await change(o, "PICKED_UP");
}
function health(ok) {
  $("#health").textContent = ok ? "System online" : "Reconnecting";
  $(".online em").style.background = ok ? "#14b777" : "#ef8734";
}
async function init() {
  $("#new").disabled = $("#pause").disabled = true;
  $("#list").innerHTML = '<div class="pad">Starting the demo fleet…</div>';
  const a = await api("demo", null, { shops: shops.map(point) });
  restaurants = a.restaurants;
  customer = a.customers[0];
  riders = a.riders.map((r, i) => ({ ...r, p: starts[i], name: names[i] }));
  await ping(riders[0]);
  const first = await create(0, 0, 64900);
  await assign(first);
  await Promise.all(riders.map(ping));
  await create(1, 1, 34900);
  const third = await create(2, 2, 49900);
  await assign(third);
  await change(await create(3, 3, 89900), "READY");
  await create(4, 4, 26900);
  for (let i = 0; i < 3; i++) {
    const past = await create(5, 5, 29900);
    await assign(past);
    await change(past, "DELIVERED");
    sample();
  }
  ready = true;
  $("#new").disabled = $("#pause").disabled = false;
  health(true);
  select(first);
  setInterval(tick, 5000);
}
async function tick() {
  if (busy) return;
  busy = true;
  try {
    if (!paused)
      for (const r of riders) {
        const o = orders.find(
          (o) => rider(o) === r && o.status === "PICKED_UP",
        );
        if (!o) continue;
        const points = route(shops[o.shop], ends[o.area]);
        o.segment ??= o.num === 1048 ? 4 : 0;
        const dest = points[o.segment],
          len = Math.hypot(dest[0] - r.p[0], dest[1] - r.p[1]);
        if (len <= 8) {
          r.p = dest;
          if (o.segment === points.length - 1) {
            await ping(r);
            await change(o, "DELIVERED");
          } else o.segment++;
        } else r.p = r.p.map((v, i) => v + ((dest[i] - v) * 8) / len);
      }
    await Promise.all(riders.map(ping));
    if (orders.some((o) => o.status === "READY" && !o.rider_id))
      await Promise.all(riders.map(accept));
    if (!paused)
      for (const o of orders) {
        const age = Date.now() - Date.parse(o.updated_at);
        if (o.status === "ACCEPTED" && age > 60000 + o.shop * 10000)
          await change(o, "READY");
        else if (o.status === "READY" && o.rider_id && age > 45000)
          await change(o, "PICKED_UP");
      }
    await Promise.all(
      orders
        .filter(live)
        .map(async (o) =>
          Object.assign(o, await api("orders/" + o.id, customer)),
        ),
    );
    health(true);
    sample();
    render();
  } catch (e) {
    health(false);
    render();
    error(e);
  } finally {
    busy = false;
  }
}
async function track(
  o,
  signal,
  viewer = customer,
  update = render,
  disconnected = () => {},
) {
  while (!signal.aborted && live(o))
    try {
      const response = await fetch("/api/orders/" + o.id + "/track", {
        headers: { Authorization: "Bearer " + viewer.token },
        signal,
      });
      if ([401, 403, 404].includes(response.status)) {
        disconnected(
          response.status === 401
            ? "Session expired. Open Track order with a fresh token."
            : "Order unavailable for this account.",
        );
        return;
      }
      if (!response.ok) throw Error("Tracking unavailable");
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let buffer = "";
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const events = buffer.split("\n\n");
        buffer = events.pop();
        for (const event of events)
          if (event.startsWith("data: ")) {
            const data = JSON.parse(event.slice(6));
            if (
              !signal.aborted &&
              data.updated_at >= o.updated_at &&
              !(
                data.updated_at === o.updated_at &&
                data.rider_location &&
                data.rider_location.seen < o.rider_location?.seen
              )
            ) {
              Object.assign(o, data);
              update();
              if (!live(o)) {
                await reader.cancel();
                return;
              }
            }
          }
      }
      if (!signal.aborted && live(o)) throw Error("Stream closed");
    } catch {
      if (!signal.aborted) disconnected();
      if (!signal.aborted) await new Promise((r) => setTimeout(r, 2000));
    }
}
function select(o) {
  current = o;
  tracking?.abort();
  tracking = new AbortController();
  track(o, tracking.signal);
  render();
}
const samples = [[0, 0, 0, 0]];
function metrics(active) {
  const times = active.map((o) => o.eta_seconds).filter((x) => x != null);
  const avg = times.length
    ? Math.ceil(times.reduce((a, b) => a + b, 0) / times.length / 60)
    : 0;
  return [
    active.length,
    riders.filter(online).length,
    avg,
    orders.filter((o) => o.status === "DELIVERED").length,
  ];
}
function sample() {
  samples.push(metrics(orders.filter(live)));
  if (samples.length > 36) samples.shift();
}
function stats(active) {
  const values = metrics(active);
  const sparks = values.map((_, k) => {
    const series = [...samples, values].map((v) => v[k]);
    const high = Math.max(1, ...series);
    return series
      .map((n, i) =>
        [(i * 114) / (series.length - 1), 39 - (n * 34) / high].join(","),
      )
      .join(" ");
  });
  $("#stats").innerHTML = [
    ["Active orders", "shopping-bag", "#ef4135", active.length],
    ["Online riders", "bike", "#3478ee", values[1]],
    [
      "Avg. ETA",
      "timer",
      "#ea951b",
      (values[2] || "—") + "<small> min</small>",
    ],
    [
      "Delivered",
      "circle-check-big",
      "#10ae78",
      orders.filter((o) => o.status === "DELIVERED").length,
    ],
  ]
    .map(
      ([title, i, c, n], k) =>
        '<div class="stat" title="Recent session samples" style="--c:' +
        c +
        '"><div class="statlabel"><span>' +
        icon(i) +
        "</span>" +
        title +
        '</div><div class="value">' +
        n +
        '</div><svg class="spark" aria-hidden="true" viewBox="0 0 115 45" preserveAspectRatio="none"><defs><linearGradient id="g' +
        k +
        '" x2="0" y2="1"><stop stop-color="' +
        c +
        '" stop-opacity=".22"/><stop offset="1" stop-color="' +
        c +
        '" stop-opacity="0"/></linearGradient></defs><polygon points="0,45 ' +
        sparks[k] +
        ' 114,45" fill="url(#g' +
        k +
        ')"/><polyline points="' +
        sparks[k] +
        '" fill="none" stroke="' +
        c +
        '" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2"/></svg></div>',
    )
    .join("");
}
function row(o) {
  const [name, emoji, bg] = food[o.shop];
  return (
    '<button class="row ' +
    (o === current ? "chosen" : "") +
    '" data-order="' +
    o.id +
    '"><span class="food" style="background:' +
    bg +
    '">' +
    emoji +
    "</span><span><strong>" +
    name +
    "</strong><small>#TMT-" +
    o.num +
    '</small></span><span class="right"><span class="pill ' +
    o.status +
    '">' +
    labels[o.status] +
    "</span><small>" +
    (live(o) ? icon("clock-3") + eta(o) : "₹" + o.total / 100) +
    "</small></span></button>"
  );
}
function render() {
  const page = tab(),
    active = orders.filter(live);
  document
    .querySelectorAll("nav a")
    .forEach((a) => a.classList.toggle("active", a.dataset.tab === page));
  $("h1").textContent = {
    dispatch: "Live dispatch",
    orders: "Orders",
    riders: "Riders",
  }[page];
  $("#dashboard").hidden = page !== "dispatch";
  $("#table").hidden = page === "dispatch";
  $("#detail").hidden = page !== "dispatch";
  stats(active);
  const matching = active.filter((o) => !filter || o.status === filter);
  $("#count").textContent = matching.length;
  $("#list").innerHTML =
    matching.map(row).join("") ||
    '<div class="pad">No active orders for this filter.</div>';
  $("#find").hidden = page === "dispatch";
  const term = $("#find input").value.toLowerCase().trim();
  if (page === "orders")
    $("#table").innerHTML = orders
      .filter((o) =>
        [
          food[o.shop][0],
          o.id,
          "#TMT-" + o.num,
          areas[o.area],
          rider(o)?.name,
          labels[o.status],
        ]
          .join(" ")
          .toLowerCase()
          .includes(term),
      )
      .sort((a, b) => b.num - a.num)
      .map(row)
      .join("");
  if (page === "riders")
    $("#table").innerHTML = riders
      .map((r, i) =>
        !r.name.toLowerCase().includes(term)
          ? ""
          : '<button class="row" data-rider="' +
            i +
            '">' +
            icon("bike") +
            r.name +
            (online(r)
              ? ' <span class="pill">Online</span>'
              : ' <span class="pill CANCELLED">Offline</span>') +
            '<span class="right">' +
            active.filter((o) => rider(o) === r).length +
            " / " +
            r.capacity +
            " slots used</span>" +
            icon("chevron-right") +
            "</button>",
      )
      .join("");
  if (!$("#table").innerHTML)
    $("#table").innerHTML = '<div class="pad">No matches found.</div>';
  if (!current) return;
  $("#trip").hidden = false;
  $("#trip").innerHTML =
    icon(current.rider_location ? "bike" : "store") +
    "<span><strong></strong><small></small></span>" +
    (current.eta_seconds == null ? "" : "<b>" + eta(current) + "</b>") +
    icon("chevron-right");
  $("#trip strong").textContent =
    (live(current) && rider(current)?.name) || food[current.shop][0];
  $("#trip small").textContent = live(current)
    ? leg(current)
    : labels[current.status];
  $("#trip").title =
    "Distance is measured in a straight line. Open order details.";
  draw(current, riders);
  $("#detail").innerHTML =
    '<article class="split"><div><h2>#TMT-' +
    current.num +
    " · " +
    food[current.shop][0] +
    '</h2><div class="hint">' +
    (rider(current)?.name || labels[current.status]) +
    " → " +
    areas[current.area] +
    " · ₹" +
    current.total / 100 +
    '</div></div><div class="line"><button id="ask">' +
    icon("message-circle") +
    'Ask support</button><button id="inspect">Order details ' +
    icon("chevron-right") +
    "</button></div></article>";
  $("#inspect").onclick = details;
  $("#ask").onclick = support;
}
function timeline(o) {
  const steps =
    o.status === "CANCELLED"
      ? ["PLACED", "CANCELLED"]
      : Object.keys(labels).slice(0, 5);
  return (
    '<div class="steps">' +
    steps
      .map(
        (s, i) =>
          '<span class="' +
          (i <= steps.indexOf(o.status) ? "passed" : "") +
          '">' +
          ({ ACCEPTED: "Accepted", PICKED_UP: "Picked up" }[s] || labels[s]) +
          "</span>",
      )
      .join("") +
    "</div>"
  );
}
$("#lookup").onclick = () => {
  modal(
    "Track an API order",
    '<p>Use your order ID and the customer JWT from the API. This view follows the live tracking stream.</p><form autocomplete="off"><label>Order ID<input required id="oid" placeholder="Order UUID"></label><label>Customer JWT<input required type="password" autocomplete="off" id="jwt" placeholder="Paste token"></label><button class="primary">Start tracking</button></form><p id="feedback" role="status"></p>',
  );
  const dialog = $("dialog"),
    controller = new AbortController();
  dialog.addEventListener(
    "close",
    () => {
      controller.abort();
      $("#content").replaceChildren();
    },
    { once: true },
  );
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    const viewer = {
      token: $("#jwt")
        .value.trim()
        .replace(/^Bearer\s+/i, ""),
    };
    const id = encodeURIComponent($("#oid").value.trim());
    const feedback = $("#feedback");
    feedback.textContent = "Checking access…";
    e.currentTarget.querySelector("button").disabled = true;
    try {
      const o = await api("orders/" + id, viewer);
      if (controller.signal.aborted) return;
      $("#content").innerHTML =
        '<div id="snapshot"></div><p id="connection"></p><button class="option" id="reason">Why is it late?</button><p id="reasonText"></p>';
      const status = $("#connection"),
        reason = $("#reasonText");
      const show = () => {
        const loc = o.rider_location;
        $("#snapshot").innerHTML =
          '<div class="split"><h2>' +
          labels[o.status] +
          '</h2><span class="pill ' +
          o.status +
          '">' +
          (live(o) ? "ETA " + eta(o) : "Tracking ended") +
          "</span></div>" +
          timeline(o) +
          "<p>Payment · " +
          o.payment_status +
          "<br>Rider · " +
          (o.rider_id || "Unassigned") +
          "<br>" +
          (loc
            ? (loc.online ? "Last ping" : "Offline") +
              " · " +
              new Date(loc.seen).toLocaleTimeString() +
              "<br>" +
              loc.lat.toFixed(5) +
              ", " +
              loc.lng.toFixed(5)
            : "") +
          "</p>";
        if (loc) {
          const distance = document.createElement("strong");
          distance.textContent =
            leg(o) + (loc.online ? " · straight line" : "");
          $("#snapshot").append(distance);
        }
        $("#reason").hidden = !live(o);
        if (!live(o)) reason.textContent = "";
        status.textContent = live(o)
          ? "Connected · " + new Date().toLocaleTimeString()
          : "Final status received";
      };
      show();
      if (live(o)) status.textContent = "Opening live stream…";
      track(
        o,
        controller.signal,
        viewer,
        show,
        (message) => (status.textContent = message || "Reconnecting…"),
      );
      $("#reason").onclick = async () => {
        try {
          const response = (
            await api("support/ask", viewer, {
              order_id: o.id,
              question: "Why is it late?",
            })
          ).answer;
          if (live(o)) reason.textContent = response;
        } catch (e) {
          reason.textContent = e.message;
        }
      };
    } catch (err) {
      feedback.textContent = err.message;
      if (feedback.isConnected) $("form button").disabled = false;
    }
  };
};
function details() {
  const o = current,
    next =
      o.status === "ACCEPTED"
        ? "READY"
        : o.status === "READY" && o.rider_id
          ? "PICKED_UP"
          : o.status === "PICKED_UP"
            ? "DELIVERED"
            : null;
  modal(
    "Order #TMT-" + o.num,
    timeline(o) +
      '<span class="pill ' +
      o.status +
      '">' +
      labels[o.status] +
      "</span><p>" +
      food[o.shop][0] +
      " → " +
      areas[o.area] +
      "<br>Paid ₹" +
      o.total / 100 +
      " · ETA " +
      eta(o) +
      "<br>Rider · " +
      (rider(o)?.name || "Unassigned") +
      "</p><small>" +
      o.id +
      "</small><p>Drop-off · " +
      o.delivery_location.lat.toFixed(5) +
      ", " +
      o.delivery_location.lng.toFixed(5) +
      "</p>" +
      (next
        ? '<button class="option primary" id="advance">Mark ' +
          labels[next].toLowerCase() +
          "</button>"
        : "") +
      (["ACCEPTED", "READY"].includes(o.status)
        ? '<button class="option" id="cancel">Cancel order</button>'
        : "") +
      '<button class="option" id="support">Ask support</button>',
  );
  function act(status) {
    $("dialog").close();
    change(o, status).then(render).catch(error);
  }
  if ($("#advance")) $("#advance").onclick = () => act(next);
  if ($("#cancel")) $("#cancel").onclick = () => act("CANCELLED");
  $("#support").onclick = support;
}
function support() {
  const o = current;
  modal(
    "Order support",
    '<div class="supportOrder"><span class="food" style="background:' +
      food[o.shop][2] +
      '">' +
      food[o.shop][1] +
      "</span><div><strong>" +
      food[o.shop][0] +
      "</strong><small>#TMT-" +
      o.num +
      " · " +
      areas[o.area] +
      '</small></div><span class="pill ' +
      o.status +
      '">' +
      labels[o.status] +
      "</span></div>" +
      '<div id="answer" role="log" aria-label="Support messages"></div>' +
      '<div class="prompts"><button class="option">Where is my order?</button><button class="option">Why is it late?</button></div>' +
      '<form class="composer"><input aria-label="Question" required maxlength="500" placeholder="Ask about this delivery"><button class="primary" aria-label="Send question">' +
      icon("arrow-right") +
      "</button></form>",
  );
  const chat = $("#answer"),
    form = $(".composer"),
    input = form.querySelector("input");
  const controls = document.querySelectorAll(
    ".prompts button,.composer button",
  );
  function message(text, style) {
    const bubble = document.createElement("div");
    bubble.className = style;
    bubble.textContent = text;
    chat.append(bubble);
    chat.scrollTop = chat.scrollHeight;
    return bubble;
  }
  async function ask(question) {
    const q = question.trim();
    if (!q || controls[0].disabled) return;
    controls.forEach((el) => (el.disabled = true));
    input.value = "";
    message(q, "question");
    const bubble = message("Checking your order…", "response");
    try {
      const data = await api("support/ask", customer, {
        order_id: o.id,
        question: q,
      });
      bubble.textContent = data.answer;
      const source = document.createElement("small");
      source.textContent = "Order data · " + new Date().toLocaleTimeString();
      bubble.append(source);
      if (chat.isConnected) {
        const pill = $(".supportOrder .pill");
        pill.className = "pill " + data.status;
        pill.textContent = labels[data.status];
      }
    } catch (e) {
      bubble.textContent = e.message;
    } finally {
      controls.forEach((el) => (el.disabled = false));
      chat.scrollTop = chat.scrollHeight;
    }
  }
  document
    .querySelectorAll(".prompts .option")
    .forEach((b) => (b.onclick = () => ask(b.textContent)));
  form.onsubmit = (e) => {
    e.preventDefault();
    ask(input.value);
  };
}
function showRider(i) {
  const r = riders[i],
    batch = orders.filter((o) => live(o) && rider(o) === r);
  modal(
    r.name,
    "<p>" +
      batch.length +
      " of " +
      r.capacity +
      " slots in use · " +
      Object.values(point(r.p))
        .map((n) => n.toFixed(4))
        .join(", ") +
      "</p>" +
      batch.map(row).join(""),
  );
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || !ready) return;
  const { order, id, rider: index } = b.dataset;
  if (order) {
    $("dialog").close();
    const o = orders.find((x) => x.id === order);
    const same = current === o;
    select(o);
    if (tab() === "orders" || same) details();
    else if (innerWidth < 880)
      $("#fleet").scrollIntoView({ behavior: "smooth" });
  }
  if (index !== undefined) showRider(index);
  if (id === "home" || id === "shop") details();
  else if (id !== undefined) showRider(id);
});
$("#filter").onclick = () => {
  modal(
    "Filter active orders",
    ["", "ACCEPTED", "READY", "PICKED_UP"]
      .map(
        (s) =>
          '<button class="option" data-status="' +
          s +
          '">' +
          (labels[s] || "All active orders") +
          (s === filter ? icon("check") : "") +
          "</button>",
      )
      .join(""),
  );
  document.querySelectorAll(".option").forEach(
    (b) =>
      (b.onclick = () => {
        filter = b.dataset.status;
        $("#filter").style.color = filter ? "var(--red)" : "";
        $("dialog").close();
        render();
      }),
  );
};
$("#new").onclick = () => {
  modal(
    "New demo order",
    '<form><label>Restaurant<select id="shop">' +
      food
        .map(([name], i) => '<option value="' + i + '">' + name + "</option>")
        .join("") +
      '</select></label><label>Delivery area<select id="area">' +
      areas
        .map((name, i) => '<option value="' + i + '">' + name + "</option>")
        .join("") +
      '</select></label><label>Order total (₹)<input type="number" required min="1" max="100000" step="0.01" value="450"></label><p>Simulate payment and restaurant acceptance. Mark ready from order details to dispatch now.</p><button class="primary">Create order</button></form>',
  );
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    $("form button").disabled = true;
    try {
      const o = await create(
        +$("#shop").value,
        +$("#area").value,
        Math.round($("form input").value * 100),
      );
      orders.unshift(orders.pop());
      filter = "";
      select(o);
      $("dialog").close();
      location.hash = "dispatch";
      details();
    } catch (err) {
      $("dialog").close();
      error(err);
    }
  };
};
$("#pause").onclick = () => {
  paused = !paused;
  $("#pause").innerHTML =
    icon(paused ? "play" : "pause") + (paused ? "Resume demo" : "Pause demo");
  $(".live").innerHTML = paused ? "Paused" : "<em></em>Live";
  notice(
    paused
      ? "Movement paused. Rider pings and dispatch stay active."
      : "Demo resumed",
  );
};
$("#profile").onclick = () =>
  modal(
    "Demo operator",
    '<p>Chinmay Kalgutkar · Bengaluru</p><p>This isolated demo uses simulated orders, payments and rider pings on an illustrative map. Refresh to start a new fleet.</p><a class="more" href="/docs" target="_blank">Open API docs ' +
      icon("arrow-up-right") +
      "</a>",
  );
$("#find input").oninput = render;
$("#trip").onclick = details;
window.onhashchange = () => {
  $("#find input").value = "";
  render();
};
render();
init().catch((e) => {
  health(false);
  error(e);
  $("#list").innerHTML =
    '<div class="pad">Fleet unavailable. <button onclick="location.reload()">Retry</button></div>';
});
