# Microsoft 365 and Resend mail

## Before deploying

Review **Email Management → Provider Profiles** for every sending organization, including SYSTEM if it sends mail. Keep an active Resend profile with a shared service address marked **Default for organization** during the pilot. Confirm that existing templates and school rules reference active profiles belonging to that organization. Review queued messages before changing a default.

Unassigned mail requires an explicit default. A pinned template or rule selects its own profile first. Otherwise an organization category assignment takes priority over its default. If neither exists, the same order applies to global profiles explicitly shared with the organization. A profile uses its assigned category mailbox or its default service address. Changing a template's old sender field, personal contact information or outbox From field cannot change that address. Unassigned queue entries resolve the default when dispatched. There is no automatic provider failover.

When activating a profile, **Keep existing routes and save** leaves conflicting categories with their current providers and saves the other changes, including the new default. **Review routing** takes you to the first conflict without saving. To move password resets to the organization default, open the current provider, set **Delivery by category → Password resets** to **Unassigned**, and save. Check any template or rule that pins a provider separately.

For each Resend profile designate a shared address at a verified domain. Resend relies on the administrator to designate a service address. Managed profiles use the active service address list approved by a built-in SuperAdmin. The portal cannot detect whether a registered address belongs to a person. Do not put personal accounts in that list.

## Set up the school connection

1. Ask the Microsoft 365 administrator for the exact service mailbox user principal name, permission to send through Graph, and a pilot staff mailbox. Use a service mailbox whose principal name matches its sending address. Confirm the staff domain and restrict app access to the intended mailboxes. Scoped [Exchange application roles](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac) and tenant-wide Entra permissions are additive. An unscoped Mail.Send grant can defeat mailbox scoping.
2. Provision the certificate and RSA private key on the server that runs the app and every outbox worker. Use a restricted secret mount or a protected directory outside the checkout and web root. The app expects a PEM key readable only by its process account. A production certificate should meet the organization's certificate policy. If the administrator approves the proposed self-signed certificate, the following Linux example creates a new pair. Set the runtime account first. Use a new directory on renewal to prevent overwriting the working pair.

```sh
APP_USER=replace_with_actual_service_account
sudo mkdir -m 700 /etc/aminapp-mail-v1 &&
sudo openssl req -x509 -newkey rsa:2048 -sha256 -days 730 -nodes \
  -keyout /etc/aminapp-mail-v1/aminapp.key -out /etc/aminapp-mail-v1/aminapp.crt \
  -subj "/CN=aminapp" &&
sudo chmod 600 /etc/aminapp-mail-v1/aminapp.key &&
sudo chown "$APP_USER" /etc/aminapp-mail-v1 /etc/aminapp-mail-v1/aminapp.key /etc/aminapp-mail-v1/aminapp.crt
```

3. Send only the public `aminapp.crt` to the Microsoft administrator. Never upload a private key into the portal, a repository, chat, email or an issue. On Windows restrict file ACLs to the service identity and administrators.
4. Choose how to locate the certificate files on every web and worker process.

   - **Volume folders** can be typed or pasted directly into each Microsoft 365 profile. For example, put `aminapp.crt` and `aminapp.key` in `/data/aminapp` for one domain and a separate pair with the same filenames in `/data/mail/example.org` for another. The form suggests immediate subfolders containing either file. Nested folders work without appearing in the suggestions. Use letters, digits, underscores, hyphens and dots, without a leading dot. Keep these folders private, outside uploads and free of symbolic links. The profile stores a folder relative to the volume. Set `MICROSOFT_MAIL_VOLUME_ROOT` on any process where the volume is mounted somewhere other than `/data`.
   - **Server aliases** support custom filenames, other paths and organization restrictions. The built-in `default` uses `/etc/aminapp/aminapp.crt` and `/etc/aminapp/aminapp.key`. For the versioned directory in step 2, set `MICROSOFT_MAIL_CERTIFICATES` to the JSON array below and restart the web and worker processes. Use absolute paths on Windows. Add `orgId` to restrict a pair to one organization. A volume folder referenced by an alias or legacy connection is reserved for that configuration. An alias such as `school-v1` pointing to both files in `/data/aminapp` appears alongside its folder as a single option.

```json
[{"id":"school-v1","certificatePath":"/etc/aminapp-mail-v1/aminapp.crt","privateKeyPath":"/etc/aminapp-mail-v1/aminapp.key"}]
```

5. Sign in with a built-in SuperAdmin account. Choose the active organization in the sidebar, then open **Email Management / Provider Profiles / Add Provider Profile**. The provider screens and ledger follow the active organization. Select Microsoft 365 and confirm the application IDs and staff domain for this provider. Enter the **Certificate folder path or alias**. You can use **Check certificate** and **Test connection** before saving to check the local pair and Microsoft authentication. Register shared service addresses and choose a default mailbox. Save as inactive if installation is pending. Enable the profile, save, reopen it and use **Send test**. This sends a fixed message to the same saved service mailbox. Verify receipt, Sent Items and the ledger before enabling production routes.
6. Assign a low-risk template to the Microsoft profile. Verify the sender and receipt with approved test recipients. Protect account recovery by testing password reset through the configured service profile before rolling out further. Leave high-volume mail on Resend. To use Microsoft for general mail, make the tested profile the organization default and review all template and notification overrides.

## Checking a Railway volume from a local app

Certificate checks use the same storage policy as uploads. A configured `UPLOAD_MODE` takes priority over the App Defaults upload backend. Local mode checks the server filesystem. Railway Proxy uses the existing `RAILWAY_GATEWAY_BASE_URL` and `FILE_GATEWAY_SHARED_KEY`. Azure Blob and S3 do not support certificate volume paths.

Deploy the updated app on the Railway service with the certificate volume mounted. It must serve the signed `POST /internal/file-gateway/microsoft-mail/validate` route. An HTTP 404 on this route means validation did not reach the certificate folder. Check that the service at `RAILWAY_GATEWAY_BASE_URL` is running the version containing the new route. Restart the local app after updating it.

Enter `/data/aminapp` in **Certificate folder path or alias**. The form accepts typed folders without scanning the local disk for suggestions. **Check certificate** reads the pair on Railway. **Test connection** also asks Railway to authenticate with the tenant and client IDs from the form. Only the validation result and certificate metadata return to the local app. The gateway never downloads the key to the client or returns a Microsoft access token.

The provider list, activation checks and expiry checks use the same gateway. If the gateway is unavailable, active profiles cannot pass validation using files on the local machine. Save as inactive to keep a draft. Sending mail, including **Send test**, still requires the sending process to have access to the certificate files.

## Managing access

Only built-in SuperAdmins register service addresses, manage credentials and change sharing or delegation. The organization admin permissions on each local profile independently enable choosing a default, assigning categories and sending tests. Existing section permissions still apply. The global sharing list starts empty. Sharing grants service delivery only. Configuration history retains the last 100 saves with actor ID and changed field names. Turning off successful delivery logging keeps failure entries.

Existing Microsoft profiles using MICROSOFT_MAIL_CONNECTIONS continue to read that setting until edited. On first save the form imports the connection and mailbox list and selects the legacy alias. Keep that server setting for its certificate paths until you move to another alias. Existing Resend keys remain encrypted when the replacement key is blank.

## Personal pilot

Enable the personal option on a local Microsoft profile. Have an authorized staff member sign out, sign in with Microsoft again and open a student survey email preview. Choose **My mailbox** under **Send now from**. Send only to an approved test recipient. Confirm the copy in the user's Sent Items and the personal mode in the ledger. Choose the default service option for ordinary invitations. Scheduled invitations always use the organization service account.

The app uses [MSAL client credentials](https://learn.microsoft.com/en-us/entra/msal/javascript/node/certificate-credentials) and sends through the signed-in user's tenant-scoped Microsoft object ID. Personal delivery requires the original active, non-impersonated school session, a matching tenant and domain, an active account and school membership, and an enabled profile. The outbox stores a short-lived reference, never a bearer token or session cookie. Dispatch within 15 minutes. If the session expires or a permission check fails, prepare a fresh invitation. Password resets, account notices, session reminders, reports, news and generic queued mail have no personal option.

## Operations and rollback

- The [Graph mail API](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0) returns HTTP 202 for acceptance. The outbox's sent status records handoff. Check Microsoft message trace to confirm delivery. The ledger records the request ID and omits Microsoft message bodies.
- HTTP 429 responses defer the same queue row using Retry-After, with up to four retries. An ambiguous network failure requires checking Sent Items before resending. No fallback sends through a second provider. For HTTP 403 check mailbox permissions and scope with the Microsoft administrator.
- Provider screens display expiry. The outbox dispatcher checks once daily per process and logs renewal warnings inside 60, 30, 14 and 7 days. Monitor the worker logs. Register the replacement public certificate before switching paths, restart all instances, retest, then retire the old certificate. If a key may be compromised, have the administrator revoke the credential immediately.
- For rollback pause dispatch, disable personal sending, restore Resend as the default, return pinned profiles to Resend, review pending messages, disable the Microsoft profile, then resume. Cancel pending personal invitations and prepare new ones with the intended sender. Do not replay previously accepted mail.
- Automated checks run with `node --test test/email-microsoft365.test.js test/email-mail-administration.test.js`. The certificate test uses disposable files and requires OpenSSL. Microsoft and Resend requests are mocked.
