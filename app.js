const STORAGE_KEY = "haven-rental-data-v1";

const initialData = {
  properties: [
    { id: "p1", name: "Maple House", address: "24 Maple Street", city: "Portland", units: 4 },
    { id: "p2", name: "The Willow", address: "108 Willow Avenue", city: "Portland", units: 3 },
    { id: "p3", name: "Cedar Flats", address: "7 Cedar Lane", city: "Beaverton", units: 6 }
  ],
  tenancies: [
    { id: "t1", tenant: "Olivia Bennett", email: "olivia@example.com", propertyId: "p1", rent: 1850, dueDay: 1, startDate: "2025-08-01", endDate: "", status: "Active" },
    { id: "t2", tenant: "Ethan Brooks", email: "ethan@example.com", propertyId: "p2", rent: 1625, dueDay: 1, startDate: "2025-11-01", endDate: "", status: "Active" },
    { id: "t3", tenant: "Mia Chen", email: "mia@example.com", propertyId: "p3", rent: 2100, dueDay: 5, startDate: "2025-06-15", endDate: "", status: "Active" },
    { id: "t4", tenant: "Noah Williams", email: "noah@example.com", propertyId: "p1", rent: 1725, dueDay: 1, startDate: "2025-07-01", endDate: "", status: "Active" }
  ],
  payments: [
    { id: "r1", tenancyId: "t1", amount: 1850, date: "", status: "Paid", note: "" },
    { id: "r2", tenancyId: "t2", amount: 1625, date: "", status: "Paid", note: "" },
    { id: "r3", tenancyId: "t3", amount: 2100, date: "", status: "Pending", note: "" },
    { id: "r4", tenancyId: "t4", amount: 1725, date: "", status: "Pending", note: "" }
  ],
  tickets: [
    { id: "m1", title: "Kitchen tap is dripping", propertyId: "p1", tenancyId: "t1", priority: "Normal", status: "Open", description: "The kitchen faucet has been dripping steadily since yesterday.", createdAt: "2026-11-12" },
    { id: "m2", title: "Heating needs a check", propertyId: "p3", tenancyId: "t3", priority: "High", status: "In progress", description: "The thermostat is on, but the living room is not warming up.", createdAt: "2026-11-10" }
  ]
};

const clone = (value) => JSON.parse(JSON.stringify(value));
let data = {properties:[],tenancies:[],payments:[],tickets:[]};
let rentalOrganizationId = null;
let rentalOrganizationRole = null;
let toastTimer;

// Server records are authoritative. Never fall back to demo data or browser storage.
function saveData() { throw new Error("Browser persistence is disabled; use the MYOPS API."); }
async function rentalGet(path) {
  const response = await fetch(path,{credentials:"same-origin",cache:"no-store"});
  if(!response.ok) throw new Error("MYOPS data request failed ("+response.status+")");
  return response.json();
}
async function loadRemoteData() {
  const orgs = await rentalGet("/api/rental/organizations");
  if(!Array.isArray(orgs.organizations) || !orgs.organizations.length) throw new Error("No authorized MYOPS organization");
  const org = orgs.organizations.find(x=>["owner","admin","manager"].includes(x.role)) || orgs.organizations[0];
  rentalOrganizationId = org.organization_id;
  rentalOrganizationRole = org.role;
  const resources = ["properties","leases","payments","tickets"];
  const results = await Promise.all(resources.map(resource=>rentalGet("/api/rental/data?resource="+resource+"&organization_id="+encodeURIComponent(rentalOrganizationId))));
  const [properties,leases,payments,tickets] = results.map(r=>r.items || []);
  data = {
    properties:properties.map(p=>({id:p.id,name:p.name,address:p.address,city:p.unit_label||"",units:Math.max(1,Number(p.parking_spaces)||1)})),
    tenancies:leases.map(l=>({id:l.id,tenant:"Tenant",email:"",propertyId:l.property_id,rent:Number(l.monthly_rent),dueDay:1,startDate:l.start_date,endDate:l.end_date||"",status:l.status==="active"?"Active":"Ended"})),
    payments:payments.map(p=>({id:p.id,tenancyId:p.lease_id,amount:Number(p.amount),date:(p.paid_at||p.due_date||"").slice(0,10),status:p.status==="paid"?"Paid":"Pending",note:p.reference||""})),
    tickets:tickets.map(t=>({id:t.id,title:t.title,propertyId:leases.find(l=>l.id===t.lease_id)?.property_id||"",tenancyId:t.lease_id,priority:"Normal",status:t.status==="in_progress"?"In progress":t.status==="resolved"||t.status==="closed"?"Resolved":"Open",description:t.description||"",createdAt:(t.created_at||"").slice(0,10)}))
  };
  render();
  document.dispatchEvent(new Event('rental-data-ready'));
}
function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function money(value) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function initials(name) {
  return String(name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
}

function propertyById(id) {
  return data.properties.find((property) => property.id === id);
}

function tenancyById(id) {
  return data.tenancies.find((tenancy) => tenancy.id === id);
}

function propertyName(id) {
  return propertyById(id)?.name || "Property removed";
}

function tenantName(id) {
  return tenancyById(id)?.tenant || "Tenant removed";
}

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function currentMonthPayments() {
  const month = monthKey(new Date());
  const payments = data.payments.filter((payment) => payment.date?.startsWith(month));
  const scheduled = data.tenancies
    .filter((tenancy) => {
      if (tenancy.status !== "Active") return false;
      if (tenancy.startDate && tenancy.startDate.slice(0, 7) > month) return false;
      if (tenancy.endDate && tenancy.endDate.slice(0, 7) < month) return false;
      return !payments.some((payment) => payment.tenancyId === tenancy.id);
    })
    .map((tenancy) => ({
      id: `scheduled-${tenancy.id}-${month}`,
      tenancyId: tenancy.id,
      amount: tenancy.rent,
      date: dueDateFor(tenancy),
      status: "Pending",
      note: "Monthly rent",
      scheduled: true
    }));
  return [...payments, ...scheduled];
}

function paymentStatus(payment) {
  if (payment.status === "Paid") return "Paid";
  const tenancy = tenancyById(payment.tenancyId);
  const dueDay = Number(payment.date?.slice(8, 10) || tenancy?.dueDay || 1);
  return new Date().getDate() > dueDay ? "Overdue" : "Pending";
}

function badge(status) {
  const classes = {
    Paid: "paid", Pending: "pending", Overdue: "overdue", Active: "active",
    Open: "pending", "In progress": "progress", Resolved: "resolved",
    Normal: "normal", High: "high", Urgent: "urgent", Ended: "pending"
  };
  return `<span class="badge badge-${classes[status] || "pending"}">${escapeHTML(status)}</span>`;
}

function setTableState(tbodyId, emptyId, isEmpty) {
  document.getElementById(tbodyId).closest("table").classList.toggle("hidden", isEmpty);
  document.getElementById(emptyId).classList.toggle("hidden", !isEmpty);
}

function renderDashboard() {
  const properties = data.properties;
  const tenancies = data.tenancies.filter((tenancy) => tenancy.status === "Active");
  const thisMonth = currentMonthPayments();
  const collected = thisMonth.filter((payment) => payment.status === "Paid").reduce((sum, payment) => sum + Number(payment.amount), 0);
  const total = thisMonth.reduce((sum, payment) => sum + Number(payment.amount), 0);
  const openTickets = data.tickets.filter((ticket) => ticket.status !== "Resolved");
  const occupied = tenancies.length;
  const totalUnits = properties.reduce((sum, property) => sum + Number(property.units), 0);
  const stats = [
    ["Properties", properties.length, `${totalUnits} total units`, "▦"],
    ["Occupied units", `${occupied} / ${totalUnits}`, `${totalUnits ? Math.round((occupied / totalUnits) * 100) : 0}% occupancy rate`, "⌂"],
    ["Monthly rent", money(tenancies.reduce((sum, tenancy) => sum + Number(tenancy.rent), 0)), "Across active tenancies", "＄"],
    ["Open maintenance", openTickets.length, `${data.tickets.filter((ticket) => ticket.priority === "Urgent" && ticket.status !== "Resolved").length} urgent requests`, "⚒"]
  ];
  document.getElementById("dashboard-stats").innerHTML = stats.map(([title, amount, note, icon]) => `<article class="stat-card"><div class="stat-top">${title}<span class="stat-icon">${icon}</span></div><strong>${amount}</strong><div class="stat-note">${note}</div></article>`).join("");
  document.getElementById("rent-collected").textContent = money(collected);
  document.getElementById("rent-total").textContent = `of ${money(total)} expected`;
  document.getElementById("rent-progress").style.width = `${total ? Math.min(100, Math.round(collected / total * 100)) : 0}%`;
  document.getElementById("rent-rate").textContent = `${total ? Math.round(collected / total * 100) : 0}% collected`;
  document.getElementById("rent-list").innerHTML = thisMonth.length ? thisMonth.map((payment) => `<div class="rent-row"><span class="rent-avatar">${escapeHTML(initials(tenantName(payment.tenancyId)))}</span><span class="rent-person"><strong>${escapeHTML(tenantName(payment.tenancyId))}</strong><small>${escapeHTML(propertyName(tenancyById(payment.tenancyId)?.propertyId))}</small></span><span class="rent-amount">${money(payment.amount)}</span>${badge(paymentStatus(payment))}</div>`).join("") : '<div class="empty-inline">No rent recorded for this month.</div>';
  document.getElementById("attention-list").innerHTML = openTickets.length ? openTickets.slice(0, 4).map((ticket) => `<div class="attention-item"><span class="attention-icon">⚒</span><span class="attention-copy"><strong>${escapeHTML(ticket.title)}</strong><small>${escapeHTML(propertyName(ticket.propertyId))} · ${escapeHTML(formatDate(ticket.createdAt))}</small></span><span class="attention-priority">${escapeHTML(ticket.priority)}</span></div>`).join("") : '<div class="empty-inline">All caught up. No open requests.</div>';
  document.getElementById("dashboard-properties").innerHTML = properties.length ? properties.slice(0, 3).map((property) => {
    const occupiedUnits = tenancies.filter((tenancy) => tenancy.propertyId === property.id).length;
    const rent = tenancies.filter((tenancy) => tenancy.propertyId === property.id).reduce((sum, tenancy) => sum + Number(tenancy.rent), 0);
    return `<article class="property-tile"><div class="property-art"><div class="property-building"></div></div><div class="property-info"><strong>${escapeHTML(property.name)}</strong><p>${escapeHTML(property.address)}, ${escapeHTML(property.city)}</p><div class="property-meta"><span>${occupiedUnits} of ${property.units} units</span><strong>${money(rent)}/mo</strong></div></div></article>`;
  }).join("") : '<div class="empty-inline">Add your first property to get started.</div>';
}

function renderProperties() {
  const occupied = data.tenancies.filter((tenancy) => tenancy.status === "Active");
  document.getElementById("properties-summary").textContent = `${data.properties.length} properties · ${data.properties.reduce((sum, property) => sum + Number(property.units), 0)} total units`;
  document.getElementById("properties-table").innerHTML = data.properties.map((property) => {
    const tenants = occupied.filter((tenancy) => tenancy.propertyId === property.id);
    const rent = tenants.reduce((sum, tenancy) => sum + Number(tenancy.rent), 0);
    return `<tr><td><strong>${escapeHTML(property.name)}</strong></td><td>${escapeHTML(property.address)}, ${escapeHTML(property.city)}</td><td>${property.units}</td><td>${tenants.length} / ${property.units} occupied</td><td>${money(rent)} <small>per month</small></td><td>${["owner","admin"].includes(rentalOrganizationRole) ? `<button type="button" data-delete-property="${escapeHTML(property.id)}">Delete</button>` : ""}</td></tr>`;
  }).join("");
  setTableState("properties-table", "properties-empty", !data.properties.length);
}

function renderTenancies() {
  const active = data.tenancies.filter((tenancy) => tenancy.status === "Active");
  document.getElementById("tenancies-summary").textContent = `${active.length} active ${active.length === 1 ? "tenancy" : "tenancies"} · ${money(active.reduce((sum, tenancy) => sum + Number(tenancy.rent), 0))} monthly rent`;
  document.getElementById("tenancies-table").innerHTML = data.tenancies.map((tenancy) => `<tr><td><strong>${escapeHTML(tenancy.tenant)}</strong><small>${escapeHTML(tenancy.email || "No email provided")}</small></td><td>${escapeHTML(propertyName(tenancy.propertyId))}</td><td>${formatDate(tenancy.startDate)}${tenancy.endDate ? ` – ${formatDate(tenancy.endDate)}` : " – Ongoing"}</td><td>${money(tenancy.rent)} <small>due on day ${tenancy.dueDay}</small></td><td>${badge(tenancy.status)}</td></tr>`).join("");
  setTableState("tenancies-table", "tenancies-empty", !data.tenancies.length);
}

function renderPayments() {
  const payments = currentMonthPayments();
  const collected = payments.filter((payment) => payment.status === "Paid").reduce((sum, payment) => sum + Number(payment.amount), 0);
  document.getElementById("payments-summary").textContent = `${money(collected)} collected this month · ${payments.filter((payment) => payment.status !== "Paid").length} outstanding`;
  document.getElementById("payments-table").innerHTML = payments.map((payment) => {
    const tenancy = tenancyById(payment.tenancyId);
    const status = paymentStatus(payment);
    return `<tr><td><strong>${escapeHTML(tenantName(payment.tenancyId))}</strong>${payment.note ? `<small>${escapeHTML(payment.note)}</small>` : ""}</td><td>${escapeHTML(propertyName(tenancy?.propertyId))}</td><td>${formatDate(payment.date || dueDateFor(tenancy))}</td><td>${money(payment.amount)}</td><td>${badge(status)}</td><td>${payment.status !== "Paid" ? `<button class="payment-action" type="button" data-mark-paid="${escapeHTML(payment.id)}">Mark paid</button>` : ""}</td></tr>`;
  }).join("");
  setTableState("payments-table", "payments-empty", !payments.length);
}

function dueDateFor(tenancy) {
  const now = new Date();
  return `${monthKey(now)}-${String(tenancy?.dueDay || 1).padStart(2, "0")}`;
}

function renderTickets() {
  const tickets = data.tickets;
  const open = tickets.filter((ticket) => ticket.status !== "Resolved").length;
  document.getElementById("maintenance-summary").textContent = `${open} open · ${tickets.length - open} resolved`;
  document.getElementById("tickets-list").innerHTML = tickets.map((ticket) => `<article class="ticket-card"><div class="ticket-top"><span class="ticket-mark">⚒</span><div class="ticket-copy"><h3>${escapeHTML(ticket.title)}</h3><p>${escapeHTML(ticket.description || "No additional details provided.")}</p><div class="ticket-meta"><span>${escapeHTML(propertyName(ticket.propertyId))}</span><span>${escapeHTML(tenantName(ticket.tenancyId))}</span><span>Reported ${formatDate(ticket.createdAt)}</span></div></div><div class="ticket-actions">${badge(ticket.priority)}<select aria-label="Update status for ${escapeHTML(ticket.title)}" data-ticket-status="${escapeHTML(ticket.id)}"><option${ticket.status === "Open" ? " selected" : ""}>Open</option><option${ticket.status === "In progress" ? " selected" : ""}>In progress</option><option${ticket.status === "Resolved" ? " selected" : ""}>Resolved</option></select></div></div></article>`).join("");
  document.getElementById("tickets-empty").classList.toggle("hidden", tickets.length > 0);
  document.getElementById("tickets-list").classList.toggle("hidden", !tickets.length);
}

function render() {
  renderDashboard();
  renderProperties();
  renderTenancies();
  renderPayments();
  renderTickets();
  updateSelects();
}

function updateSelects() {
  const propertyOptions = data.properties.map((property) => `<option value="${escapeHTML(property.id)}">${escapeHTML(property.name)} · ${escapeHTML(property.address)}</option>`).join("");
  document.querySelectorAll('select[name="propertyId"]').forEach((select) => {
    const previous = select.value;
    select.innerHTML = propertyOptions;
    if (data.properties.some((property) => property.id === previous)) select.value = previous;
    select.disabled = !data.properties.length;
  });
  const tenancyOptions = data.tenancies.map((tenancy) => `<option value="${escapeHTML(tenancy.id)}">${escapeHTML(tenancy.tenant)} · ${escapeHTML(propertyName(tenancy.propertyId))}</option>`).join("");
  document.querySelectorAll('select[name="tenancyId"]').forEach((select) => {
    const previous = select.value;
    select.innerHTML = select.name === "tenancyId" && select.closest("#ticket-form") ? '<option value="">Not specified</option>' + tenancyOptions : tenancyOptions;
    if (data.tenancies.some((tenancy) => tenancy.id === previous)) select.value = previous;
    select.disabled = !data.tenancies.length && !select.closest("#ticket-form");
  });
  const hasProperties = data.properties.length > 0;
  document.querySelector('#tenancy-form button[type="submit"]').disabled = !hasProperties;
  document.querySelector('#ticket-form button[type="submit"]').disabled = !hasProperties;
  document.querySelector('#payment-form button[type="submit"]').disabled = !data.tenancies.length;
}

function notify(message) {
  document.querySelector(".toast")?.remove();
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.setAttribute("role", "status");
  toast.textContent = message;
  document.body.append(toast);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.remove(), 2800);
}

function addRecord(collection, record) {
  throw new Error("Legacy writes are disabled until server-backed forms are available.");
}

document.querySelectorAll("[data-view]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    const view = link.dataset.view;
    document.querySelectorAll(".view").forEach((section) => section.classList.toggle("active", section.id === `${view}-view`));
    document.querySelectorAll(".nav-link").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
    document.getElementById("breadcrumb-current").textContent = link.textContent.trim();
    history.replaceState(null, "", `#${view}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
});

document.querySelectorAll("[data-open-dialog]").forEach((button) => {
  button.addEventListener("click", () => {
    updateSelects();
    document.getElementById(button.dataset.openDialog).showModal();
  });
});

document.querySelectorAll(".close-button").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
document.querySelectorAll("dialog").forEach((dialog) => dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
}));

const pendingRentalCreates = new Map();

async function submitRental(resource,body,id) {
 if(!rentalOrganizationId) throw Error("Organization unavailable");
 const params=new URLSearchParams({resource,organization_id:rentalOrganizationId});
 if(id)params.set("id",id);
 const payload=JSON.stringify(body);
 const headers={"content-type":"application/json"};
 const pendingKey=params.toString();
 if(!id){
  const pending=pendingRentalCreates.get(pendingKey);
  const key=pending?.payload===payload ? pending.key : globalThis.crypto?.randomUUID?.();
  if(key){
   pendingRentalCreates.set(pendingKey,{payload,key});
   headers["Idempotency-Key"]=key;
  }
 }
 const response=await fetch("/api/rental/write?"+params,{method:id?"PATCH":"POST",credentials:"same-origin",headers,body:payload});
 const result=await response.json();
 if(!response.ok)throw Error(result.error||"Save failed");
 if(!id && pendingRentalCreates.get(pendingKey)?.key===headers["Idempotency-Key"])pendingRentalCreates.delete(pendingKey);
 await loadRemoteData();
 return result.item;
}
async function handleRentalForm(event,resource,makeBody,dialogId) {
 event.preventDefault();
 const form=event.currentTarget,button=form.querySelector('[type="submit"]');
 if(button.disabled)return;
 button.disabled=true;
 try {
  const body=makeBody(new FormData(form));
  await submitRental(resource,body);
  form.reset();document.getElementById(dialogId).close();notify("Saved to MYOPS database.");
 }catch(error){notify(error.message||"Unable to save record.");}
 finally{button.disabled=false;updateSelects();}
}
document.getElementById("property-form").addEventListener("submit",event=>handleRentalForm(event,"properties",f=>({
 name:String(f.get("name")||"").trim(),address:String(f.get("address")||"").trim(),
 unit_label:String(f.get("city")||"").trim(),parking_spaces:Number(f.get("units")||1)
}),"property-dialog"));
document.getElementById("tenancy-form").addEventListener("submit",event=>handleRentalForm(event,"leases",f=>{
 const start_date=String(f.get("startDate")||""),end_date=String(f.get("endDate")||"");
 if(end_date&&end_date<start_date)throw Error("End date must be after start date");
 // A lease must reference an existing MYOPS user, never a free-text tenant.
 const tenant_user_id=String(f.get("tenant")||"").trim();
 if(!/^[0-9a-f-]{36}$/i.test(tenant_user_id))throw Error("Enter the tenant's MYOPS user UUID in the tenant field.");
 return {property_id:String(f.get("propertyId")),tenant_user_id,monthly_rent:Number(f.get("rent")),currency:"MYR",start_date,end_date:end_date||null,status:"active"};
},"tenancy-dialog"));
document.getElementById("payment-form").addEventListener("submit",event=>handleRentalForm(event,"payments",f=>({
 lease_id:String(f.get("tenancyId")),amount:Number(f.get("amount")),due_date:String(f.get("date")),
 paid_at:new Date().toISOString(),status:"paid",reference:String(f.get("note")||"").trim()
}),"payment-dialog"));
document.getElementById("ticket-form").addEventListener("submit",event=>handleRentalForm(event,"tickets",f=>{
 const lease_id=String(f.get("tenancyId")||"");
 if(!lease_id)throw Error("Select a tenancy for this ticket.");
 const statusMap={"Open":"open","In progress":"in_progress","Resolved":"resolved"};
 return {lease_id,title:String(f.get("title")||"").trim(),description:String(f.get("description")||"").trim(),status:statusMap[f.get("status")]||"open"};
},"ticket-dialog"));
document.addEventListener("click",async event=>{
 const button=event.target.closest("[data-delete-property]");
 if(!button || !rentalOrganizationId || !["owner","admin"].includes(rentalOrganizationRole))return;
 if(!window.confirm("Delete this property? This cannot be undone."))return;
 button.disabled=true;
 try {
  const params=new URLSearchParams({resource:"properties",organization_id:rentalOrganizationId,id:button.dataset.deleteProperty});
  const response=await fetch("/api/rental/write?"+params,{method:"DELETE",credentials:"same-origin"});
  const result=await response.json();if(!response.ok)throw Error(result.error||"Unable to delete property.");
  await loadRemoteData();notify("Property deleted.");
 } catch(error) {notify(error.message||"Unable to delete property.");}
 finally {button.disabled=false;}
});
document.addEventListener("click",async event=>{
 const button=event.target.closest("[data-mark-paid]");
 if(!button)return;
 const payment=data.payments.find(x=>x.id===button.dataset.markPaid);
 if(!payment){notify("Create a payment record first.");return;}
 button.disabled=true;
 try{await submitRental("payments",{status:"paid",paid_at:new Date().toISOString()},payment.id);notify("Payment updated.");}
 catch(error){notify(error.message);}
 finally{button.disabled=false;}
});
document.addEventListener("change",async event=>{
 const select=event.target.closest("[data-ticket-status]");
 if(!select)return;
 const statuses={"Open":"open","In progress":"in_progress","Resolved":"resolved"};
 select.disabled=true;
 try{await submitRental("tickets",{status:statuses[select.value]},select.dataset.ticketStatus);notify("Ticket updated.");}
 catch(error){notify(error.message);await loadRemoteData().catch(()=>{});}
 finally{select.disabled=false;}
});

document.getElementById("notifications-button").addEventListener("click", () => {
  const open = data.tickets.filter((ticket) => ticket.status !== "Resolved").length;
  const outstanding = currentMonthPayments().filter((payment) => paymentStatus(payment) !== "Paid").length;
  notify(open || outstanding ? `${open} open maintenance request${open === 1 ? "" : "s"} · ${outstanding} rent payment${outstanding === 1 ? "" : "s"} outstanding` : "You’re all caught up.");
});

const now = new Date();
document.getElementById("today-label").textContent = now.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
document.getElementById("greeting-time").textContent = now.getHours() < 12 ? "Good morning" : now.getHours() < 18 ? "Good afternoon" : "Good evening";
const initialView = window.location.hash.slice(1);
const initialLink = document.querySelector(`[data-view="${initialView}"]`);
if (initialLink) initialLink.click();
// Legacy forms require a server-side identity-aware migration before writes are safe.

loadRemoteData().catch(error=>{document.querySelector("#dashboard-stats").textContent="Unable to load OpsRental data: "+error.message;});
