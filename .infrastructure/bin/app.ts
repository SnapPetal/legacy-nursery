#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { GithubOidcStack } from '../lib/github-oidc-stack';
import { StorefrontStack } from '../lib/storefront-stack';

const app = new cdk.App();

const setting = (contextKey: string, envKey: string): string | undefined =>
  app.node.tryGetContext(contextKey) ?? process.env[envKey] ?? undefined;

const env: cdk.Environment = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1',
};

const tags = { Project: 'LegacyNursery', Environment: 'Production', ManagedBy: 'CDK' };

// One-time bootstrap for GitHub Actions. Deploy locally with admin credentials:
//   npx cdk deploy LegacyNurseryGithubOidc
// Defaults (cdk.json context) target SnapPetal/legacy-nursery and the account's
// existing GitHub OIDC provider.
const githubRepo = setting('githubRepo', 'GITHUB_REPOSITORY');
if (githubRepo) {
  const ownerId = setting('githubOwnerId', 'GITHUB_REPOSITORY_OWNER_ID');
  const repoId = setting('githubRepoId', 'GITHUB_REPOSITORY_ID');
  new GithubOidcStack(app, 'LegacyNurseryGithubOidc', {
    env,
    tags,
    terminationProtection: true,
    repository: githubRepo,
    repositoryIds: ownerId && repoId ? { ownerId: String(ownerId), repoId: String(repoId) } : undefined,
    environment: setting('githubEnvironment', 'GITHUB_DEPLOY_ENVIRONMENT') ?? 'production',
    existingProviderArn: setting('githubOidcProviderArn', 'GITHUB_OIDC_PROVIDER_ARN'),
    cdkQualifier: setting('cdkQualifier', 'CDK_QUALIFIER'),
  });
}

const zoneName = setting('siteZoneName', 'SITE_ZONE_NAME');
const subdomain = setting('siteSubdomain', 'SITE_SUBDOMAIN');

new StorefrontStack(app, 'LegacyNurseryStorefront', {
  env,
  tags,
  description: 'Legacy Nursery sample storefront: CloudFront + S3 site, HTTP API + Lambda + DynamoDB commerce',
  domain: zoneName && subdomain ? { zoneName, subdomain } : undefined,
});
