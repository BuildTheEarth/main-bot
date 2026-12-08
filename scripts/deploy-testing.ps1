#Requires -Version 7.0
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$')]
    [string]$Repository,

    [string]$InfisicalProjectId = $env:INFISICAL_PROJECT_ID,
    [string]$InfisicalEnvironment = 'test',
    [switch]$EnableReviewerDatabaseAccess
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$InfisicalProjectId) { throw 'Set INFISICAL_PROJECT_ID or pass -InfisicalProjectId.' }

$mutex = [System.Threading.Mutex]::new($false, 'BuildTheEarthMainBotTestingDeploy')
$locked = $false
$oldImage = $env:TEST_BOT_IMAGE
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $locked = $mutex.WaitOne(0)
    if (!$locked) { throw 'A testing deployment is already running on this host.' }
    if (git status --porcelain) { throw 'Commit or stash local changes before deploying.' }
    $null = Get-Command docker, infisical
    docker info --format 'Docker {{.ServerVersion}}'

    $commit = (git rev-parse HEAD).Trim()
    $remote = "https://github.com/$Repository.git"
    foreach ($branch in 'testing', 'development') {
        $ref = "refs/heads/$branch"
        if (git ls-remote --heads $remote $ref) {
            git fetch --no-tags $remote $ref
            git merge-base --is-ancestor FETCH_HEAD $commit
        }
    }

    git push $remote "${commit}:refs/heads/testing"
    $env:TEST_BOT_IMAGE = "main-bot:test-$commit"
    docker build -t $env:TEST_BOT_IMAGE .
    docker run --rm --entrypoint node $env:TEST_BOT_IMAGE --test tests/test-config.test.cjs

    $inject = @('secrets-manager', 'run', "--projectId=$InfisicalProjectId", "--env=$InfisicalEnvironment", '--path=/main-bot', '--')
    $checkProfile = 'if (!/^\d{17,20}$/.test(process.env.TEST_DISCORD_APPLICATION_ID ?? "")) throw new Error("Set TEST_DISCORD_APPLICATION_ID."); if ((process.env.TEST_DISCORD_REVIEWER_ROLE_IDS ?? "").split(",").some(id => !/^\d{17,20}$/.test(id.trim()))) throw new Error("Set TEST_DISCORD_REVIEWER_ROLE_IDS.");'
    infisical @inject docker run --rm --env TEST_DISCORD_APPLICATION_ID --env TEST_DISCORD_REVIEWER_ROLE_IDS --entrypoint node $env:TEST_BOT_IMAGE -e $checkProfile
    $compose = @('-f', 'compose.test.yml')
    if ($EnableReviewerDatabaseAccess) { $compose += @('-f', 'compose.test-review.yml') }
    infisical @inject docker compose @compose up -d --wait --wait-timeout 90

    $container = docker ps -aq --filter 'label=com.docker.compose.project=main-bot-test' --filter 'label=com.docker.compose.service=bot'
    if (@($container).Count -ne 1 -or !$container) { throw 'Expected one testing bot container.' }
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    while ($true) {
        if ((docker inspect --format '{{.State.Running}}' $container) -ne 'true') {
            throw 'The preview exited before becoming ready. Check the bot container logs.'
        }
        $log = docker logs $container 2>&1 | Out-String
        if ($log.Contains('Local suggestion test ready in Main Testing and Staff Testing.')) { break }
        if ([DateTime]::UtcNow -ge $deadline) { throw 'The preview did not become ready in Discord.' }
        Start-Sleep -Seconds 2
    }

    $testing = git ls-remote --heads $remote refs/heads/testing
    if (($testing -split '\s+')[0] -ne $commit) {
        throw 'The testing branch advanced during deployment. Deploy its new head before promoting.'
    }
    git push $remote "${commit}:refs/heads/development"
    Write-Host "Deployed $commit to the test bot and promoted it to development."
} finally {
    Pop-Location
    $env:TEST_BOT_IMAGE = $oldImage
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
