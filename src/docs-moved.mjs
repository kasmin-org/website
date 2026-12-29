// Pages of the documentation that got a new address. Version 0.66 sorted the docs anew: ten areas (people, events,
// money, …) instead of the long folder "admin". Used for the redirects of docs/latest/… and docs/dev/… (htaccessRules)
// and for the version menu, which keeps the page when it switches between versions before and after the move.
// Both ways only count where the version has no page under the address itself; older versions keep their own pages.

/** Former page → the page that has its content now. */
export const MOVED = {
	// Up to 0.65.
	'admin/installation': 'installation/overview',
	'admin/hosting': 'installation/technical/requirements',
	'admin/docker': 'installation/docker',
	'admin/installation-problems': 'installation/troubleshooting',
	'admin/upgrading': 'installation/upgrading',
	'admin/proxies': 'installation/technical/proxies',
	'admin/accounting': 'accounting/do-i-need-it',
	'admin/fixed-assets': 'accounting/advanced',
	'admin/invoices': 'money/invoices',
	'admin/bank-reconciliation': 'money/payments',
	'admin/correcting-mistakes': 'money/correcting-mistakes',
	'admin/expenses': 'money/expenses',
	'admin/organisations': 'money/organisations',
	'admin/supplier-invoices': 'money/organisations',
	'admin/families': 'people/families',
	'admin/groups': 'people/groups',
	'admin/memberships': 'people/memberships',
	'admin/event-memberships': 'people/memberships',
	'admin/person-fields': 'people/person-fields',
	'admin/import': 'people/import',
	'admin/events': 'events/events',
	'admin/participant-roles': 'events/events',
	'admin/event-planning': 'events/templates',
	'admin/calendar': 'events/calendar',
	'admin/registration': 'events/registration',
	'admin/forms': 'events/forms',
	'admin/lists': 'events/lists',
	'admin/mail': 'communication/mail',
	'admin/newsletter': 'communication/newsletter',
	'admin/letters': 'communication/letters',
	'admin/automations': 'administration/automations',
	'admin/dashboard-and-reports': 'administration/dashboard',
	'admin/login': 'administration/login',
	'admin/privacy': 'administration/privacy',
	'admin/roles': 'administration/roles',
	'admin/system': 'administration/system',
	'admin/api': 'api/rest',
	'admin/migrate-with-ai': 'api/ai-assistants',
	'data-migration/overview': 'people/import',
	'data-migration/webling': 'people/webling',
	'data-migration/with-ai': 'api/ai-assistants',
	'getting-started/web-hosting': 'installation/web-hosting',
	'getting-started/docker': 'installation/docker',
	'getting-started/first-login': 'getting-started/first-setup',
	// Only on docs/dev/…, between 0.65 and 0.66.
	'admin/database': 'installation/technical/database',
	'admin/templates': 'communication/templates',
	'operations/overview': 'installation/technical/overview',
	'operations/installation': 'installation/technical/installer',
	'operations/hosting': 'installation/technical/requirements',
	'operations/cron': 'installation/cron',
	'operations/update-history': 'installation/upgrading',
	'operations/admin-forms': 'administration/dashboard',
	'operations/admin-lists': 'administration/dashboard',
	'operations/settings-switches': 'administration/system',
	'operations/contact-details': 'people/people',
	'operations/fixed-person-fields': 'people/person-fields',
	'operations/person-picker': 'people/groups',
	'operations/forms': 'events/forms',
	'operations/public-forms': 'events/registration',
	'operations/mailings': 'communication/mailings',
};

/** New pages without a page of their own before → the former page with the same subject (version menu only). */
const FORMER = {
	'accounting/bookings': 'admin/accounting',
	'accounting/chart-of-accounts': 'admin/accounting',
	'accounting/closing': 'admin/accounting',
	'accounting/example-year': 'admin/accounting',
	'accounting/reports': 'admin/accounting',
	'api/tokens': 'admin/api',
	'api/webhooks': 'admin/api',
	'api/examples': 'admin/api',
	'api/missing': 'admin/api',
	'communication/mailings': 'admin/mail',
	'communication/templates': 'admin/invoices',
	'installation/backup': 'admin/upgrading',
	'installation/cron': 'admin/hosting',
	'installation/mail-server': 'admin/mail',
	'installation/technical/database': 'admin/hosting',
	'installation/technical/installer': 'admin/installation',
	'people/people': 'admin/registration',
};

/** The page of a version with the content of `page`: the page itself, its new or its former address; null if none. */
export function equivalentPage(pages, page) {
	if (pages.includes(page)) return page;
	if (pages.includes(MOVED[page])) return MOVED[page];
	// Several former pages can have moved to one new page: the first one the version has counts.
	const former = Object.keys(MOVED).filter((old) => MOVED[old] === page);
	return [...former, FORMER[page]].find((old) => pages.includes(old)) ?? null;
}
