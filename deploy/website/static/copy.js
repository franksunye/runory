for (const card of document.querySelectorAll(".prompts article")) {
  const button = card.querySelector("button");
  const message = card.querySelector('[role="status"]');
  const brief = card.querySelector(".brief");
  const zh = document.documentElement.lang.startsWith("zh");
  button.hidden = false;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(brief.textContent);
      message.textContent = zh ? "已复制指令" : "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(brief);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      message.textContent = zh ? "请手动复制所选指令" : "Copy the selected text manually.";
      return;
    }
    const role = card.id === "owner-brief" ? "owner" : "dispatcher";
    window.runoryTrack?.("copy_agent_prompt", { prompt_role: role });
  });
}
