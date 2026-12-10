const form = document.querySelector("#project-form");
const field = document.querySelector("#project");
const status = document.querySelector("#status");
const reference = /^[a-z0-9]{20}$/;
const projectUrl = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/;

form.hidden = false;
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = field.value.trim();
  const ref = reference.test(value) ? value : projectUrl.exec(value)?.[1];
  if (!ref) {
    field.setCustomValidity("Use the 20-character project reference or the HTTPS project URL from Supabase.");
    field.reportValidity();
    return;
  }
  for (const token of document.querySelectorAll("[data-ref]")) token.textContent = ref;
  for (const link of document.querySelectorAll("[data-dashboard]")) {
    link.href = "https://supabase.com/dashboard/project/" + ref + "/" + link.dataset.dashboard;
  }
  status.textContent = "Commands and dashboard links are ready for " + ref + ".";
});
field.addEventListener("input", () => {
  field.setCustomValidity("");
  for (const token of document.querySelectorAll("[data-ref]")) token.textContent = "YOUR_PROJECT_REF";
  for (const link of document.querySelectorAll("[data-dashboard]")) link.href = "https://supabase.com/dashboard";
  status.textContent = "The project URL is in the Connect panel of your Supabase dashboard.";
});
