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
const ping = (r) => api("riders/" + r.id + "/location", r, point(r.p));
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
async function assign(o, r) {
  await change(o, "READY");
  for (let i = 0; i < 30 && !o.rider_id; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await accept(r);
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
  await assign(first, riders[0]);
  await Promise.all(riders.map(ping));
  await create(1, 1, 34900);
  const third = await create(2, 2, 49900);
  await assign(third, riders[2]);
  await change(await create(3, 3, 89900), "READY");
  await create(4, 4, 26900);
  for (let i = 0; i < 3; i++) {
    const past = await create(5, 5, 29900);
    await assign(past, riders[5]);
    await change(past, "DELIVERED");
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
          if (++o.segment === points.length) {
            await ping(r);
            await change(o, "DELIVERED");
          }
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
    render();
  } catch (e) {
    health(false);
    error(e);
  } finally {
    busy = false;
  }
}
async function track(o, signal) {
  while (!signal.aborted)
    try {
      const response = await fetch("/api/orders/" + o.id + "/track", {
        headers: { Authorization: "Bearer " + customer.token },
        signal,
      });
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
            if (data.updated_at >= o.updated_at) {
              Object.assign(o, data);
              render();
            }
          }
      }
    } catch {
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
const sparks = [
  "0,30 10,27 19,19 28,21 38,13 48,17 57,26 65,24 76,14 85,18 95,11 105,13 114,4",
  "0,30 12,29 22,21 32,23 44,14 54,19 65,12 74,17 84,11 94,14 105,5 114,7",
  "0,12 10,18 20,15 30,23 40,10 50,14 60,19 70,17 80,27 92,21 102,27 114,18",
  "0,33 10,27 20,29 31,21 41,26 51,16 61,18 71,9 82,15 94,9 104,11 114,3",
];
function stats(active) {
  const times = active.map((o) => o.eta_seconds).filter((x) => x != null);
  const avg = times.length
    ? Math.ceil(times.reduce((a, b) => a + b, 0) / times.length / 60)
    : "—";
  $("#stats").innerHTML = [
    ["Active orders", "shopping-bag", "#ef4135", active.length],
    ["Online riders", "bike", "#3478ee", riders.length],
    ["Avg. ETA", "timer", "#ea951b", avg + "<small> min</small>"],
    [
      "Delivered",
      "circle-check-big",
      "#10ae78",
      orders.filter((o) => o.status === "DELIVERED").length,
    ],
  ]
    .map(
      ([title, i, c, n], k) =>
        '<div class="stat" style="--c:' +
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
  if (page === "orders")
    $("#table").innerHTML = orders.slice().reverse().map(row).join("");
  if (page === "riders")
    $("#table").innerHTML = riders
      .map(
        (r, i) =>
          '<button class="row" data-rider="' +
          i +
          '">' +
          icon("bike") +
          r.name +
          '<span class="right">' +
          active.filter((o) => rider(o) === r).length +
          " / " +
          r.capacity +
          " slots used</span>" +
          icon("chevron-right") +
          "</button>",
      )
      .join("");
  if (!current) return;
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
    "Support · #TMT-" + o.num,
    '<button class="option">Where is my order?</button><button class="option">Why is it late?</button><form><input aria-label="Question" required maxlength="500" placeholder="Ask about this delivery"><button class="primary">Ask support</button></form><p id="answer" role="status"></p>',
  );
  async function ask(question) {
    const answer = $("#answer");
    try {
      answer.textContent = (
        await api("support/ask", customer, { order_id: o.id, question })
      ).answer;
    } catch (e) {
      answer.textContent = e.message;
    }
  }
  document
    .querySelectorAll(".option")
    .forEach((b) => (b.onclick = () => ask(b.textContent)));
  $("form").onsubmit = (e) => {
    e.preventDefault();
    ask($("input").value);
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
        Math.round($("input").value * 100),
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
window.onhashchange = render;
render();
init().catch((e) => {
  health(false);
  error(e);
  $("#list").innerHTML =
    '<div class="pad">Fleet unavailable. <button onclick="location.reload()">Retry</button></div>';
});
