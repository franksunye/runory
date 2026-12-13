// Only fixed interaction names enter opt-in analytics. Never send field text.
(() => {
  const sheet = document.querySelector(".worksheet");
  const fields = sheet.querySelector("ol");
  const toggle = sheet.querySelector("[data-fields]");
  const message = sheet.querySelector('[role="status"]');
  const zh = document.documentElement.lang.startsWith("zh");

  function showFields(show) {
    fields.hidden = !show;
    toggle.setAttribute("aria-expanded", String(show));
    toggle.textContent = show ? (zh ? "收起字段" : "Hide fields") : (zh ? "查看字段" : "Show fields");
  }

  showFields(false);
  toggle.addEventListener("click", () => showFields(fields.hidden));
  sheet.querySelector("[data-print]").addEventListener("click", () => {
    window.print();
    window.runoryTrack?.("print_form_click");
  });
  sheet.querySelector("[data-copy]").addEventListener("click", async () => {
    const lines = Array.from(fields.children, row => row.textContent + "  __________");
    const text = [sheet.querySelector("h2").textContent, "", ...lines, "", sheet.querySelector("small").textContent];
    try {
      await navigator.clipboard.writeText(text.join("\n"));
      message.textContent = zh ? "已复制空白表" : "Blank form copied";
    } catch {
      showFields(true);
      const range = document.createRange();
      range.selectNodeContents(fields);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      message.textContent = zh ? "请手动复制所选字段" : "Copy the selected fields manually.";
      return;
    }
    window.runoryTrack?.("copy_blank_form");
  });
  sheet.querySelector(".actions").hidden = false;
})();
