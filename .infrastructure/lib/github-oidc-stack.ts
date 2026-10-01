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
   * Numeric owner and repository IDs. Repos with immutable subject claims send
   * `repo:<owner>@<ownerId>/<repo>@<repoId>:...`, which survives renames.
   */
  readonly repositoryIds?: { readonly ownerId: string; readonly repoId: string };
  /** Default: GitHubActionsLegacyNurseryDeploy */
  readonly roleName?: string;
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

    const subjects = [`repo:${props.repository}:environment:${props.environment}`];
    if (props.repositoryIds) {
      const [owner, repo] = props.repository.split('/');
      const { ownerId, repoId } = props.repositoryIds;
      subjects.push(`repo:${owner}@${ownerId}/${repo}@${repoId}:environment:${props.environment}`);
    }

    this.deployRole = new iam.Role(this, 'GithubDeployRole', {
      roleName: props.roleName ?? 'GitHubActionsLegacyNurseryDeploy',
      description: `GitHub Actions deploy role for ${props.repository} (${props.environment})`,
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(providerArn, {
        StringEquals: {
          [`${GITHUB_OIDC_HOST}:aud`]: 'sts.amazonaws.com',
          [`${GITHUB_OIDC_HOST}:sub`]: subjects.length === 1 ? subjects[0] : subjects,
        },
      }),
    });
    cdk.Tags.of(this.deployRole).add('Repository', props.repository);
    cdk.Tags.of(this.deployRole).add('Purpose', 'github-actions-cdk-deploy');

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
      description: 'Set as the AWS_ROLE_TO_ASSUME secret on the GitHub production environment',
    });
  }
}
