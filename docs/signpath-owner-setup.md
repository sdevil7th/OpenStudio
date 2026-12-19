# SignPath owner setup for OpenStudio

Prepared 16 November 2026 for the owner's next-morning setup. No application,
credential change, signing request, release tag or publication was made by this work.

## What already exists

The installed Windows package `SouravDas.OpenStudio`, version `0.1.9.0`, reports
`SignatureKind: Store` and `Status: Ok` on this machine. The Microsoft Store path
is already in use. It signs Store-distributed MSIX packages, while the downloadable
EXE installer has its separate signing path. The current local development Release
`OpenStudio.exe` reports `NotSigned`; that does not describe the installed Store copy.

The repository already has the SignPath release workflow, validation helpers and
two artifact configurations. The [existing runbook](release-runbook.md#windows-signing-with-signpath)
describes the implementation. Foundation approval, active account configuration
and a successful production SignPath run are not confirmed by the repository.
Check your own existing account before submitting another application.

## Tomorrow: application and preparation

1. **Check existing enrollment.** Search your email for SignPath and sign in to
   [the SignPath dashboard](https://app.signpath.io/). If an organisation/project
   or pending application exists, continue it instead of creating duplicates.
   Foundation review is external; approval is not guaranteed for tomorrow.

2. **Review eligibility for the actual distributed package.** Read the
   [Foundation conditions](https://signpath.org/terms). Our top-level AGPLv3 licence
   alone is insufficient: review the bundled-component inventory and explain
   JUCE/ASIO licensing plus the WebView2/VC++ redistributables. Ask the Foundation
   about any uncertain component/system-library exception rather than assuming
   approval. The installed third-party Nolly plugin is a local test dependency;
   it must never be bundled or submitted as an OpenStudio signing target.

3. **Prepare application facts.** Use these existing project links:

   | Field | Value |
   | --- | --- |
   | Project | OpenStudio |
   | Source repository | <https://github.com/sdevil7th/OpenStudio> |
   | Website | <https://openstudio.org.in> |
   | Existing releases | <https://github.com/sdevil7th/OpenStudio/releases> |
   | Licence | GNU AGPLv3; verify the public repository's current licence page |
   | Intended artifacts | Windows app, Support/crash helpers, downloadable installer |

   Give your own maintainer identity/contact and describe the real release process.
   Do not claim existing SignPath signatures or skip the component questions.

4. **Prepare people and public policy.** Enable MFA for participating GitHub and
   SignPath accounts. Decide the actual authors/committers, reviewers and signing
   approvers. Finalise [the policy draft](code-signing-policy.md) with names or
   real team links; disclose actual network behaviour and link the verified
   [website privacy policy](https://openstudio.org.in/privacy). Publish/link the
   reviewed policy from home/download/release pages in the separate website repo.
   Keep its draft/unapproved status accurate until approval; add Foundation
   attribution when the signing arrangement is active. Do not invent team members
   or claim all network use is user-triggered without checking update behaviour.

5. **Apply once, if needed.** Open the [Foundation application](https://signpath.org/apply.html),
   supply the facts/policy above and retain its confirmation. Form fields can
   change; use the current form and answer follow-up requests truthfully.
   If approval is pending, stop here. Preparing the policy and application is a
   useful completion point; repeatedly running unsigned builds cannot obtain approval.

## After approval: configure the account

6. **Configure the project and trusted origin.** In the approved organisation,
   create/select the OpenStudio project and use its actual project slug.
   Set its repository to `https://github.com/sdevil7th/OpenStudio`.
   Add the predefined **GitHub.com** Trusted Build System at organisation level,
   then link it to this project. Install the
   [SignPath GitHub App](https://github.com/apps/signpath) for this repository
   as required for origin/audit verification. Follow the current
   [GitHub integration documentation](https://docs.signpath.io/trusted-build-systems/github).
   The existing Foundation path builds on GitHub-hosted runners; local EXEs are
   not a substitute for verified GitHub artifacts.

7. **Import the exact artifact configurations.** In the project configuration,
   import these reviewed XML files with these exact slugs:

   | Slug | Local source | Files signed |
   | --- | --- | --- |
   | `windows-payload` | [windows-payload.xml](../packaging/signpath/windows-payload.xml) | `OpenStudio.exe`, `OpenStudioCrashReporter.exe`, `OpenStudioSupport.exe` |
   | `windows-installer` | [windows-installer.xml](../packaging/signpath/windows-installer.xml) | `OpenStudio-Setup-x64.exe` |

   Retain the ZIP roots and required `version` parameter. Product name is
   `OpenStudio`; version restrictions must match the candidate. Do not add blanket
   DLL/executable wildcards or re-sign third-party dependencies. See
   [artifact configuration documentation](https://docs.signpath.io/artifact-configuration/).

8. **Set the production signing policy.** Select the certificate supplied by the
   Foundation under its approved arrangement. Give the intended submitter permission
   and configure the actual human approvers and origin/release restrictions.
   Match the policy slug to the workflow setting below. A test/self-signed
   certificate will fail this repository's trusted-signature checks. Never install
   a test trust root on the release runner to bypass them. Refer to
   [project setup](https://docs.signpath.io/projects) and
   [user roles](https://docs.signpath.io/users/).

9. **Add the GitHub settings.** In
   [Actions secrets](https://github.com/sdevil7th/OpenStudio/settings/secrets/actions)
   and [Actions variables](https://github.com/sdevil7th/OpenStudio/settings/variables/actions),
   create the following using values from your approved SignPath account:

   | Kind | Name | Source/value |
   | --- | --- | --- |
   | Secret | `SIGNPATH_API_TOKEN` | API token for the authorised submitter |
   | Variable | `SIGNPATH_ORGANIZATION_ID` | Organisation ID |
   | Variable | `SIGNPATH_PROJECT_SLUG` | Actual project slug |
   | Variable | `SIGNPATH_SIGNING_POLICY_SLUG` | Actual production policy slug |
   | Variable | `OPENSTUDIO_WINDOWS_SIGNING_PROVIDER` | `signpath` — **set this last** |

   [API authentication instructions](https://docs.signpath.io/build-system-integration)
   explain token creation and ID locations. Keep the token in the secret store;
   do not paste it into chat, repository variables, screenshots or source control.
   Do not change the Store publisher identity to match the Foundation certificate.
   These are separate distribution/signing routes.

## First signing run and completion

10. **Prepare a reviewed candidate before running a release.** Commit/review the
    intended release source, choose a newer candidate version, review the exact
    previous-tag range and write/validate its release notes. Follow the
    [release smoke checklist](release-smoke-checklist.md) and existing release
    workflow; do not create a disposable public tag just to test account setup.
    The current workflow uses pinned SignPath/action versions; the live docs may
    show newer examples. Do not replace the workflow or upgrade actions during
    enrollment without a separate compatibility review. Local
    `tools/test-windows-signing.ps1` checks wiring, not account approval.

11. **Approve both signing requests.** The
    [release workflow](https://github.com/sdevil7th/OpenStudio/actions/workflows/release.yml)
    stages the first-party payload, requests signing, checks signatures/timestamps,
    packages the signed payload, then requests signing for the installer. Open
    each request's link, verify its repository/ref/version and approve only the
    intended artifacts. The configured wait is bounded; a timeout fails closed.
    Investigate a failed request rather than publishing intermediate unsigned files.

12. **Verify the final artifacts and record success.** Check Authenticode and
    timestamp on the returned app, both helpers and installer; install the exact
    signed candidate and verify startup/update behaviour. Generate hashes/metadata
    from those final signed artifacts. Record request IDs and the final hashes.
    No PFX/private-key purchase is required for the approved Foundation route.
    Signing an installer does not retrospectively sign existing published downloads.

    Example local verification after downloading the signed installer:

    ```powershell
    Get-AuthenticodeSignature -LiteralPath 'C:\path\to\OpenStudio-Setup-x64.exe' |
        Select-Object Status, StatusMessage, SignerCertificate, TimeStamperCertificate
    ```

    Expect a trusted valid signature and a timestamp. A successful mocked signing
    test or an unsigned local build is not production-signing evidence.

## Warning expectations

Store package signing is already available to OpenStudio. SignPath targets the
separate direct-download artifacts. Signing identifies the publisher and protects
integrity; it does not guarantee antivirus classification or immediate download
reputation. Microsoft's [SmartScreen guidance](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)
explains the distinction. Investigate an actual Defender detection and submit a
suspected false positive through the [developer submission portal](https://www.microsoft.com/en-us/wdsi/filesubmission).
