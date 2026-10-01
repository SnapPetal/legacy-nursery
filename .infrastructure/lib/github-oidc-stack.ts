import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

const GITHUB_OIDC_URL = 'https://token.actions.githubusercontent.com';
const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';

export interface GithubOidcStackProps extends cdk.StackProps {
  /** GitHub repository in "owner/repo" form. */
  readonly repository: string;
  /**
   * GitHub Actions environment the deploy job runs in. Jobs that declare an
   * environment receive an OIDC `sub` of `repo:<owner/repo>:environment:<name>`.
   */
  readonly environment: string;
  /**
   * ARN of an existing GitHub OIDC provider. An AWS account can only hold one
   * provider per URL, so pass this if another stack already created it.
   */
  readonly existingProviderArn?: string;
  /** CDK bootstrap qualifier. Default: hnb659fds */
  readonly cdkQualifier?: string;
}

/**
 * One-time, admin-deployed stack that lets GitHub Actions deploy via OIDC.
 * No long-lived AWS keys: each workflow run exchanges a short-lived GitHub
 * OIDC token for temporary credentials on this role.
 */
export class GithubOidcStack extends cdk.Stack {
  public readonly deployRole: iam.Role;

  constructor(scope: Construct, id: string, props: GithubOidcStackProps) {
    super(scope, id, props);

    if (!/^[\w.-]+\/[\w.-]+$/.test(props.repository)) {
      throw new Error(`githubRepo must be "owner/repo", got "${props.repository}"`);
    }

    const providerArn =
      props.existingProviderArn ??
      new iam.OidcProviderNative(this, 'GithubOidcProvider', {
        url: GITHUB_OIDC_URL,
        clientIds: ['sts.amazonaws.com'],
      }).oidcProviderArn;

    this.deployRole = new iam.Role(this, 'GithubDeployRole', {
      roleName: 'legacy-nursery-github-deploy',
      description: `GitHub Actions deploy role for ${props.repository} (${props.environment})`,
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(providerArn, {
        StringEquals: {
          [`${GITHUB_OIDC_HOST}:aud`]: 'sts.amazonaws.com',
          [`${GITHUB_OIDC_HOST}:sub`]: `repo:${props.repository}:environment:${props.environment}`,
        },
      }),
    });

    // CDK deploys by assuming the bootstrap roles (deploy, file-publishing,
    // lookup). The GitHub role only needs to be able to assume those.
    const qualifier = props.cdkQualifier ?? 'hnb659fds';
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'AssumeCdkBootstrapRoles',
        actions: ['sts:AssumeRole', 'sts:TagSession'],
        resources: [`arn:${this.partition}:iam::${this.account}:role/cdk-${qualifier}-*`],
      }),
    );

    new cdk.CfnOutput(this, 'GithubDeployRoleArn', {
      value: this.deployRole.roleArn,
      description: 'Set as the AWS_DEPLOY_ROLE_ARN variable on the GitHub repository',
    });
  }
}
