# Integrations

**The RAR-AI bots inside the sites** (Finance Suite and nabiad.com) are edited in one place: [bot/](bot/README.md). Their shared look, both bots, the build and the deploy steps are there.

## Admin launchers · review build

These adapters open the existing family staging app in a separate tab. Use only with a designated RAR-AI account, never a shared login. No business records, session, document text or prompt travel in the link. Only an exact fragment selects a public template. Anyone can construct that fragment. It must never confer authorization. A user with an existing RAR-AI session retains its history and memory. Keep customer data out of this personal workspace.

| Host | Placement | Gate to wire in the host |
|---|---|---|
| NABIAD Smart Finance Suite | [ES module](finance/rar-ai.mjs) inside src/app.js vAdmin overview | Supply an isolated DOM slot and actual signed-in role. Set preview to false only for confirmed normal mode. Clear the slot on logout or role/preview changes. |
| RAR SmartDocs | [Flutter Web widget](smartdocs/rar_ai_button.dart) in workspace administration | Bind canManageWorkspace to the current verified workspace permission. Default to false on loading, error, local vault or switch. Web only, keep this import out of native builds. |

The host owns its permissions. No authentication or cookies are passed between origins. Cloudflare Access and RAR-AI authenticate separately. If the login redirect drops the fragment, open the launcher again after signing in. A member or an invalid fragment gets ordinary chat. Opening an existing thread does not apply a template. In an owner session choose Use template, review the editable text and send manually.

Before enabling a host, verify access with an admin, a member and a logged-out session. Inspect network traffic for absence of credentials from the source application, referrer, business payload and automatic submissions. Confirm logout, popup blocking, mobile layout and role switching. Remove the widget or module mount to roll back. No schema change.

A future live data integration needs separate backend authorization per tenant and operation, with read-only aggregate responses, source timestamps, and explicit approval for any writes. No such integration is enabled here.
