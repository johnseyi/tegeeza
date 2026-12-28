/**
 * English message catalogue (DEC-013: English first, localisation-ready).
 * User-facing copy lives here so it can be translated without touching components.
 * Product name: Tegeeza (BRAND-001). Building names always stay alongside it.
 */

import { app } from "./sections/app";
import { auth } from "./sections/auth";
import { workspaces } from "./sections/workspaces";
import { access } from "./sections/access";
import { nav } from "./sections/nav";
import { settings } from "./sections/settings";
import { overview } from "./sections/overview";
import { building } from "./sections/building";
import { space } from "./sections/space";
import { tenants } from "./sections/tenants";
import { members } from "./sections/members";
import { errorPage } from "./sections/errorPage";
import { common } from "./sections/common";
import { reporting } from "./sections/reporting";
import { reports } from "./sections/reports";
import { guest } from "./sections/guest";
import { incidents } from "./sections/incidents";
import { lite } from "./sections/lite";
import { tracking } from "./sections/tracking";
import { company } from "./sections/company";
import { priorities } from "./sections/priorities";
import { statuses } from "./sections/statuses";
import { requests } from "./sections/requests";
import { ticket } from "./sections/ticket";
import { work } from "./sections/work";
import { personnel } from "./sections/personnel";
import { emergency } from "./sections/emergency";
import { spaceKinds } from "./sections/spaceKinds";
import { home } from "./sections/home";

/**
 * The full catalogue, for server code. Client components import only the sections they use
 * (e.g. `@/messages/sections/guest`) so pages don't ship every string (GEN-009 §3).
 */
export const m = {
  app,
  auth,
  workspaces,
  access,
  nav,
  settings,
  overview,
  building,
  space,
  tenants,
  members,
  errorPage,
  common,
  reporting,
  reports,
  guest,
  incidents,
  lite,
  tracking,
  company,
  priorities,
  statuses,
  requests,
  ticket,
  work,
  personnel,
  emergency,
  spaceKinds,
  home,
} as const;
