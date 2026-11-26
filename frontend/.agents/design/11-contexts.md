# 11 · Three contexts, one system

Same inks, components, radii and badges everywhere. What dials down from public → admin:
landscape, Wingo, white space. Data density goes up.

| | Public (guest) | Traveler | Moderator / Admin |
|---|---|---|---|
| Landscape | Full hero + footer | Header horizon strip only | Sign-in screen only |
| Wingo | Hero, empty, 404 | Empty, milestones, long waits | `managing` on empty queues only |
| Container | 1200 | 1280 | 1440 (fluid) |
| Section gap | 80–96 | 48–64 | 16–24 |
| Card padding | 32 (`comfortable`) | 24 (`standard`) | 16 (`compact`) |
| Body text | 16–18 | 16 | 14 in tables |
| Primary nav | Top nav on sky band | Slim sky header + horizon strip, page tabs | Midnight sidebar 248px (collapsible to 72) |

## Shells
The three contexts above are served by five shells — Consumer, Authentication, Transaction, Management, Workspace.
They are built: see `13-shells-and-layouts.md` for which to use and their rules.

## Role → shell
| Role | Shell |
|---|---|
| guest | ConsumerShell · AuthShell |
| `TRAVELER` | ConsumerShell · TransactionShell (booking) · WorkspaceShell (editing) |
| `AIRLINE_MODERATOR`, `HOTEL_MODERATOR` | ManagementShell (nav for their provider) |
| `ADMIN` | ManagementShell (all sections) |
