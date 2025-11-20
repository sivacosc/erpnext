// Copyright (c) 2015, Frappe Technologies Pvt. Ltd. and Contributors
// License: GNU General Public License v3. See license.txt

frappe.provide("erpnext.setup");
erpnext.setup.EmployeeController = class EmployeeController extends frappe.ui.form.Controller {
	setup() {
		this.frm.fields_dict.user_id.get_query = function (doc, cdt, cdn) {
			return {
				query: "frappe.core.doctype.user.user.user_query",
				filters: { ignore_user_type: 1 },
			};
		};
		this.frm.fields_dict.reports_to.get_query = function (doc, cdt, cdn) {
			return { query: "erpnext.controllers.queries.employee_query" };
		};
	}

	refresh() {
		erpnext.toggle_naming_series();
		// Load biometric security and check-in data
		if (this.frm.doc.name && !this.frm.is_new()) {
			this.load_security_data();
		}
	}

	load_security_data() {
		const frm = this.frm;
		frappe.call({
			method: "hrms.api.employee_security.get_employee_security_summary",
			args: {
				employee: frm.doc.name
			},
			callback: function(r) {
				if (r.message) {
					frm.events.render_security_summary(frm, r.message);
					frm.events.render_checkin_history(frm, r.message.checkins);
				}
			}
		});
	}
};

frappe.ui.form.on("Employee", {
	setup: function (frm) {
		frm.make_methods = {
			"Bank Account": () => erpnext.utils.make_bank_account(frm.doc.doctype, frm.doc.name),
		};
	},

	onload: function (frm) {
		frm.set_query("department", function () {
			return {
				filters: {
					company: frm.doc.company,
				},
			};
		});
	},
	prefered_contact_email: function (frm) {
		frm.events.update_contact(frm);
	},

	personal_email: function (frm) {
		frm.events.update_contact(frm);
	},

	company_email: function (frm) {
		frm.events.update_contact(frm);
	},

	user_id: function (frm) {
		frm.events.update_contact(frm);
	},

	update_contact: function (frm) {
		var prefered_email_fieldname = frappe.model.scrub(frm.doc.prefered_contact_email) || "user_id";
		frm.set_value("prefered_email", frm.fields_dict[prefered_email_fieldname].value);
	},

	status: function (frm) {
		return frm.call({
			method: "deactivate_sales_person",
			args: {
				employee: frm.doc.employee,
				status: frm.doc.status,
			},
		});
	},

	create_user: function (frm) {
		if (!frm.doc.prefered_email) {
			frappe.throw(__("Please enter Preferred Contact Email"));
		}
		frappe.call({
			method: "erpnext.setup.doctype.employee.employee.create_user",
			args: {
				employee: frm.doc.name,
				email: frm.doc.prefered_email,
			},
			freeze: true,
			freeze_message: __("Creating User..."),
			callback: function (r) {
				frm.reload_doc();
			},
		});
	},

	render_security_summary: function(frm, data) {
		const credentials = data.credentials;
		const devices = data.devices;
		const anomalies = data.anomalies;

		// Build status badges
		const credential_badge = credentials.active_count > 0
			? `<span class="badge badge-success">${credentials.active_count} Active</span>`
			: `<span class="badge badge-danger">0 Active</span>`;

		const device_badge = devices.total_count > 0
			? `<span class="badge badge-primary">${devices.total_count} Total</span>
			   <span class="badge badge-success">${devices.status_counts.Active} Active</span>
			   ${devices.status_counts.Pending > 0 ? `<span class="badge badge-warning">${devices.status_counts.Pending} Pending</span>` : ''}
			   ${devices.status_counts.Blocked > 0 ? `<span class="badge badge-danger">${devices.status_counts.Blocked} Blocked</span>` : ''}`
			: `<span class="badge badge-secondary">None</span>`;

		const anomaly_badge = anomalies.has_issues
			? `<span class="badge badge-danger">${anomalies.total_count} Issues</span>`
			: `<span class="badge badge-success">No Issues</span>`;

		const html = `
			<div class="security-summary" style="padding: 10px; background: #f8f9fa; border-radius: 5px; margin-bottom: 10px;">
				<div class="row">
					<div class="col-md-4">
						<strong>WebAuthn Credentials:</strong><br>
						${credential_badge}
						${credentials.last_used ? `<br><small class="text-muted">Last used: ${frappe.datetime.str_to_user(credentials.last_used)}</small>` : ''}
					</div>
					<div class="col-md-4">
						<strong>Registered Devices:</strong><br>
						${device_badge}
					</div>
					<div class="col-md-4">
						<strong>Security Status:</strong><br>
						${anomaly_badge}
						${devices.pending_count > 0 ? `<br><small class="text-warning">⚠ ${devices.pending_count} device(s) awaiting approval</small>` : ''}
					</div>
				</div>
				${anomalies.has_issues ? `
					<div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid #dee2e6;">
						<strong class="text-danger">Recent Issues (Last 7 days):</strong>
						<ul style="margin-bottom: 0;">
							${anomalies.anomaly_counts.unregistered_device > 0 ? `<li>${anomalies.anomaly_counts.unregistered_device} check-in(s) from unregistered device</li>` : ''}
							${anomalies.anomaly_counts.no_biometric > 0 ? `<li>${anomalies.anomaly_counts.no_biometric} check-in(s) without biometric verification</li>` : ''}
							${anomalies.anomaly_counts.offsite > 0 ? `<li>${anomalies.anomaly_counts.offsite} off-site check-in(s)</li>` : ''}
						</ul>
					</div>
				` : ''}
			</div>
		`;

		frm.get_field('security_summary_html').$wrapper.html(html);
	},

	render_checkin_history: function(frm, checkins) {
		if (!checkins || checkins.length === 0) {
			frm.get_field('checkin_history_html').$wrapper.html(`
				<div class="text-muted" style="padding: 20px; text-align: center;">
					No check-in records found for this employee.
				</div>
			`);
			return;
		}

		let table_rows = '';
		checkins.forEach(function(checkin) {
			// Security status badge
			let status_badge = '';
			if (checkin.security_status === 'verified') {
				status_badge = '<span class="badge badge-success" title="Fully Verified">✓ Verified</span>';
			} else if (checkin.security_status === 'partial') {
				// Determine specific violation reasons
				let violations = [];
				if (!checkin.device_verified) {
					violations.push('Unregistered Device');
				}
				if (!checkin.is_onsite) {
					violations.push('Off-site');
				}

				// Build violation text
				const violation_text = violations.length > 0
					? `<br><small class="text-muted">${violations.join(', ')}</small>`
					: '';

				status_badge = `<span class="badge badge-warning" title="Partially Verified">⚠ Partial</span>${violation_text}`;
			} else {
				status_badge = '<span class="badge badge-danger" title="Verification Failed">✗ Failed</span>';
			}

			// Anomaly indicator
			const anomaly_icon = checkin.has_anomaly ? '<span class="text-danger" title="Security Anomaly Detected">⚠</span>' : '';

			// Verification icons
			const biometric_icon = checkin.biometric_verified ? '<span class="text-success">✓</span>' : '<span class="text-muted">–</span>';
			const device_icon = checkin.device_verified ? '<span class="text-success">✓</span>' : '<span class="text-muted">–</span>';

			// Location status
			let location_badge = '';
			if (checkin.is_onsite) {
				location_badge = '<span class="badge badge-success">On-site</span>';
			} else if (checkin.distance_from_branch) {
				location_badge = `<span class="badge badge-warning">${checkin.distance_from_branch} km away</span>`;
			} else {
				location_badge = '<span class="badge badge-secondary">Unknown</span>';
			}

			// Log type badge
			const log_type_badge = checkin.log_type === 'IN'
				? '<span class="badge badge-primary">IN</span>'
				: '<span class="badge badge-secondary">OUT</span>';

			// Credential and device links
			const credential_link = checkin.webauthn_credential
				? `<a href="/app/employee-webauthn-credential/${checkin.webauthn_credential}" title="${checkin.credential_device || 'View'}">${checkin.credential_device || 'View'}</a>`
				: '<span class="text-muted">–</span>';

			const device_link = checkin.registered_device
				? `<a href="/app/employee-device/${checkin.registered_device}" title="${checkin.device_name || 'View'}">${checkin.device_name || 'View'}</a>`
				: '<span class="text-muted">–</span>';

			// Photo thumbnail
			const photo_thumbnail = checkin.checkin_photo
				? `<a href="${checkin.checkin_photo}" target="_blank" title="Click to view full size">
					 <img src="${checkin.checkin_photo}"
						  style="width: 40px; height: 40px; object-fit: cover; border-radius: 4px; vertical-align: middle;">
				   </a>`
				: '<span class="text-muted">–</span>';

			table_rows += `
				<tr class="${checkin.has_anomaly ? 'table-warning' : ''}">
					<td>${anomaly_icon}</td>
					<td>${frappe.datetime.str_to_user(checkin.time)}</td>
					<td>${log_type_badge}</td>
					<td><small>${checkin.verification_method || 'GPS Only'}</small></td>
					<td>${status_badge}</td>
					<td style="text-align: center;">${biometric_icon}</td>
					<td style="text-align: center;">${device_icon}</td>
					<td><small>${credential_link}</small></td>
					<td><small>${device_link}</small></td>
					<td>${location_badge}</td>
					<td style="text-align: center;">${photo_thumbnail}</td>
				</tr>
			`;
		});

		const html = `
			<div class="checkin-history-table" style="overflow-x: auto;">
				<table class="table table-bordered table-hover" style="margin-bottom: 0;">
					<thead class="thead-light">
						<tr>
							<th style="width: 30px;"></th>
							<th>Time</th>
							<th style="width: 50px;">Type</th>
							<th>Method</th>
							<th>Status</th>
							<th style="width: 50px; text-align: center;" title="Biometric Verified">Bio</th>
							<th style="width: 50px; text-align: center;" title="Device Verified">Dev</th>
							<th>Credential</th>
							<th>Device</th>
							<th>Location</th>
							<th style="width: 60px; text-align: center;">Photo</th>
						</tr>
					</thead>
					<tbody>
						${table_rows}
					</tbody>
				</table>
			</div>
			<div style="margin-top: 10px;">
				<small class="text-muted">
					Showing last ${checkins.length} check-ins.
					<a href="/app/employee-checkin?employee=${encodeURIComponent(frm.doc.name)}">View all check-ins →</a>
				</small>
			</div>
		`;

		frm.get_field('checkin_history_html').$wrapper.html(html);
	}
});

cur_frm.cscript = new erpnext.setup.EmployeeController({
	frm: cur_frm,
});

frappe.tour["Employee"] = [
	{
		fieldname: "first_name",
		title: "First Name",
		description: __(
			"Enter First and Last name of Employee, based on Which Full Name will be updated. IN transactions, it will be Full Name which will be fetched."
		),
	},
	{
		fieldname: "company",
		title: "Company",
		description: __("Select a Company this Employee belongs to."),
	},
	{
		fieldname: "date_of_birth",
		title: "Date of Birth",
		description: __(
			"Select Date of Birth. This will validate Employees age and prevent hiring of under-age staff."
		),
	},
	{
		fieldname: "date_of_joining",
		title: "Date of Joining",
		description: __(
			"Select Date of joining. It will have impact on the first salary calculation, Leave allocation on pro-rata bases."
		),
	},
	{
		fieldname: "reports_to",
		title: "Reports To",
		description: __(
			"Here, you can select a senior of this Employee. Based on this, Organization Chart will be populated."
		),
	},
];
