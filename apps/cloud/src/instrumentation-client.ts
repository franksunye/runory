// Install before the App Router. On browsers without a cancellable
// navigation event, a late popstate listener can lose the form to unmount.
window.addEventListener("popstate", (event) => {
  const leave = new Event("runory:field-history", { cancelable: true });
  if (!window.dispatchEvent(leave)) event.stopImmediatePropagation();
});
