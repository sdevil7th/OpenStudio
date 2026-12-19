param([Parameter(Mandatory=$true)][string]$Directory)
$ErrorActionPreference = 'Stop'
# A new private directory, ephemeral CNG key and app-local trust file. Nothing is
# installed into a certificate store or changed in the firewall/system policy.
$root = [IO.Path]::GetFullPath($Directory)
if (Test-Path -LiteralPath $root) { throw 'Use a new collaboration host directory.' }
[IO.Directory]::CreateDirectory($root) | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = New-Object Security.AccessControl.DirectorySecurity
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true,$false)
$rule = New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
$acl.AddAccessRule($rule)
[IO.Directory]::SetAccessControl($root,$acl)
$key = $null; $rsa = $null; $certificate = $null
try {
    $parameters = New-Object Security.Cryptography.CngKeyCreationParameters
    $parameters.ExportPolicy = [Security.Cryptography.CngExportPolicies]::AllowPlaintextExport
    $parameters.Parameters.Add((New-Object Security.Cryptography.CngProperty('Length',[BitConverter]::GetBytes(2048),[Security.Cryptography.CngPropertyOptions]::None)))
    # PowerShell coerces $null to an empty String for this overload. NullString
    # preserves a genuine null key name, so CNG creates an ephemeral key.
    $key = [Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::Rsa,[NullString]::Value,$parameters)
    if (-not $key.IsEphemeral) { $key.Delete(); throw 'TLS setup requires an ephemeral key.' }
    $rsa = New-Object Security.Cryptography.RSACng($key)
    $request = New-Object Security.Cryptography.X509Certificates.CertificateRequest('CN=localhost',$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $san = New-Object Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder
    $san.AddDnsName('localhost')
    $request.CertificateExtensions.Add($san.Build())
    $request.CertificateExtensions.Add((New-Object Security.Cryptography.X509Certificates.X509BasicConstraintsExtension($false,$false,0,$true)))
    $request.CertificateExtensions.Add((New-Object Security.Cryptography.X509Certificates.X509KeyUsageExtension(([Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment),$true)))
    $certificate = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5),[DateTimeOffset]::UtcNow.AddDays(7))
    $public = "-----BEGIN CERTIFICATE-----`n"+[Convert]::ToBase64String($certificate.Export([Security.Cryptography.X509Certificates.X509ContentType]::Cert),[Base64FormattingOptions]::InsertLineBreaks)+"`n-----END CERTIFICATE-----`n"
    [IO.File]::WriteAllText((Join-Path $root 'cert.pem'),$public,[Text.Encoding]::ASCII)
    $private = "-----BEGIN PRIVATE KEY-----`n"+[Convert]::ToBase64String($key.Export([Security.Cryptography.CngKeyBlobFormat]::Pkcs8PrivateBlob),[Base64FormattingOptions]::InsertLineBreaks)+"`n-----END PRIVATE KEY-----`n"
    $bytes = [Text.Encoding]::ASCII.GetBytes($private)
    [Reflection.Assembly]::LoadWithPartialName('System.Security') | Out-Null
    $protected = [Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Array]::Clear($bytes,0,$bytes.Length)
    [IO.File]::WriteAllBytes((Join-Path $root 'key.dpapi'),$protected)
} finally {
    if ($null -ne $certificate) { $certificate.Dispose() }
    if ($null -ne $rsa) { $rsa.Dispose() }
    if ($null -ne $key) { $key.Dispose() }
}
