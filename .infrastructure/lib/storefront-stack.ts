import { createHash } from 'node:crypto';
import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as cr from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { CATALOG_SEED } from '../lambda/shared/catalog-seed';

const SITE_DIR = path.join(__dirname, '..', '..', 'site');
const LAMBDA_DIR = path.join(__dirname, '..', 'lambda');

export interface StorefrontStackProps extends cdk.StackProps {
  /** Optional custom domain, e.g. { zoneName: 'example.com', subdomain: 'shop' }. */
  readonly domain?: { readonly zoneName: string; readonly subdomain: string };
}

export class StorefrontStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: StorefrontStackProps = {}) {
    super(scope, id, props);

    // ------------------------------------------------------------------
    // Data: single table for catalog + orders
    // ------------------------------------------------------------------
    const table = new dynamodb.TableV2(this, 'CommerceTable', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    this.seedCatalog(table);

    // ------------------------------------------------------------------
    // Commerce API: HTTP API -> Lambda
    // ------------------------------------------------------------------
    const fnDefaults: Partial<nodejs.NodejsFunctionProps> = {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      environment: { TABLE_NAME: table.tableName, NODE_OPTIONS: '--enable-source-maps' },
      bundling: { minify: true, sourceMap: true, target: 'node22' },
    };

    const catalogFn = new nodejs.NodejsFunction(this, 'CatalogFunction', {
      ...fnDefaults,
      entry: path.join(LAMBDA_DIR, 'catalog.ts'),
      description: 'Legacy Nursery catalog (HTML fragments for HTMX + JSON)',
      logGroup: this.logGroup('CatalogLogs'),
    });
    table.grantReadData(catalogFn);

    const ordersFn = new nodejs.NodejsFunction(this, 'OrdersFunction', {
      ...fnDefaults,
      entry: path.join(LAMBDA_DIR, 'orders.ts'),
      description: 'Legacy Nursery order intake',
      logGroup: this.logGroup('OrdersLogs'),
    });
    table.grantReadWriteData(ordersFn);

    const api = new apigw.HttpApi(this, 'CommerceApi', {
      description: 'Legacy Nursery commerce API (served via CloudFront under /api)',
      createDefaultStage: false,
    });
    new apigw.HttpStage(this, 'CommerceApiStage', {
      httpApi: api,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 50, burstLimit: 100 },
    });

    const catalogIntegration = new HttpLambdaIntegration('CatalogIntegration', catalogFn);
    const ordersIntegration = new HttpLambdaIntegration('OrdersIntegration', ordersFn);
    api.addRoutes({ path: '/api/products', methods: [apigw.HttpMethod.GET], integration: catalogIntegration });
    api.addRoutes({ path: '/api/orders', methods: [apigw.HttpMethod.POST], integration: ordersIntegration });
    api.addRoutes({ path: '/api/orders/{id}', methods: [apigw.HttpMethod.GET], integration: ordersIntegration });

    // ------------------------------------------------------------------
    // Static site origin
    // ------------------------------------------------------------------
    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // ------------------------------------------------------------------
    // Optional custom domain
    // ------------------------------------------------------------------
    let zone: route53.IHostedZone | undefined;
    let certificate: acm.ICertificate | undefined;
    let siteDomain: string | undefined;
    if (props.domain) {
      if (!cdk.Token.isUnresolved(this.region) && this.region !== 'us-east-1') {
        throw new Error('CloudFront certificates must live in us-east-1; deploy this stack there to use a custom domain.');
      }
      siteDomain = `${props.domain.subdomain}.${props.domain.zoneName}`;
      zone = route53.HostedZone.fromLookup(this, 'Zone', { domainName: props.domain.zoneName });
      certificate = new acm.Certificate(this, 'SiteCertificate', {
        domainName: siteDomain,
        validation: acm.CertificateValidation.fromDns(zone),
      });
    }

    // ------------------------------------------------------------------
    // CloudFront: one domain for site + API (no CORS needed)
    // ------------------------------------------------------------------
    const apiOrigin = new origins.HttpOrigin(cdk.Fn.select(2, cdk.Fn.split('/', api.apiEndpoint)), {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
    });

    const catalogCachePolicy = new cloudfront.CachePolicy(this, 'CatalogCachePolicy', {
      comment: 'Edge-cache catalog fragments per category and response format',
      defaultTtl: cdk.Duration.seconds(60),
      minTtl: cdk.Duration.seconds(0),
      maxTtl: cdk.Duration.minutes(5),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.allowList('category'),
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList('HX-Request'),
      enableAcceptEncodingGzip: true,
      enableAcceptEncodingBrotli: true,
    });

    const distribution = new cloudfront.Distribution(this, 'SiteDistribution', {
      comment: 'Legacy Nursery storefront',
      certificate,
      domainNames: siteDomain ? [siteDomain] : undefined,
      defaultRootObject: 'index.html',
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      minimumProtocolVersion: certificate ? cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021 : undefined,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
      },
      additionalBehaviors: {
        '/api/products*': {
          origin: apiOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
          cachePolicy: catalogCachePolicy,
          responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
          compress: true,
        },
        '/api/*': {
          origin: apiOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        },
      },
    });

    if (zone && siteDomain) {
      const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
      new route53.ARecord(this, 'SiteAliasA', { zone, recordName: siteDomain, target });
      new route53.AaaaRecord(this, 'SiteAliasAAAA', { zone, recordName: siteDomain, target });
    }

    // ------------------------------------------------------------------
    // Publish site files. Assets get a short browser cache (file names are
    // not content-hashed); HTML is always revalidated.
    // ------------------------------------------------------------------
    const assetsDeployment = new s3deploy.BucketDeployment(this, 'DeployAssets', {
      sources: [s3deploy.Source.asset(SITE_DIR, { exclude: ['*.html'] })],
      destinationBucket: siteBucket,
      exclude: ['*.html'],
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=3600')],
      memoryLimit: 512,
    });
    const htmlDeployment = new s3deploy.BucketDeployment(this, 'DeployHtml', {
      sources: [s3deploy.Source.asset(SITE_DIR, { exclude: ['*', '!*.html'] })],
      destinationBucket: siteBucket,
      exclude: ['*'],
      include: ['*.html'],
      cacheControl: [s3deploy.CacheControl.fromString('no-cache')],
      contentType: 'text/html; charset=utf-8',
      distribution,
      distributionPaths: ['/*'],
      memoryLimit: 512,
    });
    htmlDeployment.node.addDependency(assetsDeployment);

    // ------------------------------------------------------------------
    // Outputs
    // ------------------------------------------------------------------
    new cdk.CfnOutput(this, 'SiteUrl', {
      value: `https://${siteDomain ?? distribution.distributionDomainName}`,
    });
    new cdk.CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
    new cdk.CfnOutput(this, 'ApiEndpoint', { value: api.apiEndpoint });
    new cdk.CfnOutput(this, 'TableName', { value: table.tableName });
  }

  private logGroup(id: string) {
    return new logs.LogGroup(this, id, {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
  }

  /** Upserts the seed catalog; re-runs only when the seed data changes. */
  private seedCatalog(table: dynamodb.ITableV2) {
    const putRequests = CATALOG_SEED.map((p) => ({
      PutRequest: {
        Item: {
          pk: { S: 'CATALOG' },
          sk: { S: `PRODUCT#${p.id}` },
          id: { S: p.id },
          name: { S: p.name },
          description: { S: p.description },
          priceCents: { N: String(p.priceCents) },
          category: { S: p.category },
          image: { S: p.image },
        },
      },
    }));
    if (putRequests.length > 25) {
      throw new Error('BatchWriteItem accepts at most 25 items; split the catalog seed.');
    }

    const version = createHash('sha256').update(JSON.stringify(CATALOG_SEED)).digest('hex').slice(0, 12);
    const call: cr.AwsSdkCall = {
      service: 'DynamoDB',
      action: 'batchWriteItem',
      parameters: { RequestItems: { [table.tableName]: putRequests } },
      physicalResourceId: cr.PhysicalResourceId.of(`catalog-seed-${version}`),
    };
    new cr.AwsCustomResource(this, 'SeedCatalog', {
      onCreate: call,
      onUpdate: call,
      installLatestAwsSdk: false,
      policy: cr.AwsCustomResourcePolicy.fromSdkCalls({ resources: [table.tableArn] }),
    });
  }
}
