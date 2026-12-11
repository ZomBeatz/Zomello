/** What one press of Back closes: a window or menu first, then the chat, then the card, then the page. */
export function backStep(open: { modal: boolean; chat: boolean; card: boolean }): "modal" | "chat" | "card" | "page" {
  return open.modal ? "modal" : open.chat ? "chat" : open.card ? "card" : "page";
}
