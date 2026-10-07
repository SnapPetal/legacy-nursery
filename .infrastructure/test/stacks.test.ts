import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { GithubOidcStack } from '../lib/github-oidc-stack';
import { StorefrontStack } from '../lib/storefront-stack';

const env = { account: '111111111111', region: 'us-east-1' };

describe('GithubOidcStack', () => {
  const app = new cdk.App();
  const stack = new GithubOidcStack(app, 'Oidc', {
    env,
    repository: 'acme/legacy-nursery',
    environment: 'production',
  });
  const template = Template.fromStack(stack);

  it('creates the GitHub OIDC provider', () => {
    template.hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: 'https://token.actions.githubusercontent.com',
      ClientIdList: ['sts.amazonaws.com'],
    });
  });

  it('trusts only the production environment of the repo', () => {
    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: 'sts:AssumeRoleWithWebIdentity',
            Condition: {
              StringEquals: {
                'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
                'token.actions.githubusercontent.com:sub': 'repo:acme/legacy-nursery:environment:production',
              },
            },
          }),
        ],
      },
    });
  });

  it('can only assume CDK bootstrap roles', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          {
            Sid: 'AssumeCdkBootstrapRoles',
            Effect: 'Allow',
            Action: ['sts:AssumeRole', 'sts:TagSession'],
            Resource: {
              'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::111111111111:role/cdk-hnb659fds-*']],
            },
          },
        ],
      },
    });
  });

  it('also trusts the immutable (ID-based) subject when IDs are given', () => {
    const s = new GithubOidcStack(new cdk.App(), 'OidcIds', {
      env,
      repository: 'acme/legacy-nursery',
      environment: 'production',
      repositoryIds: { ownerId: '42', repoId: '1001' },
    });
    Template.fromStack(s).hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Condition: {
              StringEquals: Match.objectLike({
                'token.actions.githubusercontent.com:sub': [
                  'repo:acme/legacy-nursery:environment:production',
                  'repo:acme@42/legacy-nursery@1001:environment:production',
                ],
              }),
            },
          }),
        ],
      },
    });
  });

  it('reuses an existing provider when given', () => {
    const s = new GithubOidcStack(new cdk.App(), 'Oidc2', {
      env,
      repository: 'acme/legacy-nursery',
      environment: 'production',
      existingProviderArn: 'arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com',
    });
    Template.fromStack(s).resourceCountIs('AWS::IAM::OIDCProvider', 0);
  });

  it('rejects malformed repository names', () => {
    assert.throws(
      () => new GithubOidcStack(new cdk.App(), 'Bad', { env, repository: 'not a repo', environment: 'production' }),
      /owner\/repo/,
    );
  });
});

describe('StorefrontStack', () => {
  const app = new cdk.App();
  const stack = new StorefrontStack(app, 'Store', { env });
  const template = Template.fromStack(stack);

  it('keeps the site bucket private', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });

  it('routes /api through CloudFront to the HTTP API', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({ PathPattern: '/api/products*' }),
          Match.objectLike({ PathPattern: '/api/*' }),
        ]),
      }),
    });
  });

  it('defines the commerce routes', () => {
    for (const routeKey of ['GET /api/products', 'GET /api/products/{id}', 'POST /api/orders', 'GET /api/orders/{id}']) {
      template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: routeKey });
    }
  });

  it('retains the orders table and enables point-in-time recovery', () => {
    template.hasResource('AWS::DynamoDB::GlobalTable', {
      DeletionPolicy: 'Retain',
      Properties: Match.objectLike({
        Replicas: [Match.objectLike({ PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true } })],
      }),
    });
  });
});
