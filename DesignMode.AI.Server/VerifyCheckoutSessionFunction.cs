// Azure Functions .NET isolated worker with ASP.NET Core integration.
// Add this class to the DesignMode.AI.Server project (for example VerifyCheckoutSessionFunction.cs).
// Requires Stripe.net and STRIPE_SECRET_KEY in Function App settings.

using System;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Azure.Functions.Worker;
using Microsoft.Extensions.Logging;
using Stripe;
using Stripe.Checkout;

namespace DesignMode.AI.Server;

public sealed class VerifyCheckoutSessionFunction
{
    private readonly ILogger<VerifyCheckoutSessionFunction> _logger;

    public VerifyCheckoutSessionFunction(ILogger<VerifyCheckoutSessionFunction> logger)
    {
        _logger = logger;
    }

    [Function("VerifyCheckoutSession")]
    public async Task<IActionResult> Run(
        [HttpTrigger(AuthorizationLevel.Anonymous, "post", Route = "VerifyCheckoutSession")] HttpRequest req)
    {
        VerifyCheckoutSessionRequest? body;
        try
        {
            body = await JsonSerializer.DeserializeAsync<VerifyCheckoutSessionRequest>(req.Body,
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
        }
        catch (JsonException)
        {
            return new BadRequestObjectResult(new { error = "Invalid JSON request." });
        }

        var sessionId = body?.SessionId?.Trim();
        if (string.IsNullOrWhiteSpace(sessionId) ||
            !Regex.IsMatch(sessionId, @"^cs_(test|live)_[A-Za-z0-9]+$"))
        {
            return new BadRequestObjectResult(new { error = "A valid Stripe Checkout Session ID is required." });
        }

        var stripeSecret = Environment.GetEnvironmentVariable("StripeSecretKey");
        if (string.IsNullOrWhiteSpace(stripeSecret))
        {
            _logger.LogError("StripeSecretKey is not configured.");
            return new ObjectResult(new { error = "Payment verification is temporarily unavailable." })
            { StatusCode = StatusCodes.Status500InternalServerError };
        }

        try
        {
            var service = new SessionService(new StripeClient(stripeSecret));
            var session = await service.GetAsync(sessionId);

            // A successful redirect is not sufficient; Stripe must report paid.
            var paid = string.Equals(session.PaymentStatus, "paid", StringComparison.OrdinalIgnoreCase);
            if (!paid || session.AmountTotal is null || string.IsNullOrWhiteSpace(session.Currency))
            {
                return new OkObjectResult(new { paid = false });
            }

            var currency = session.Currency.ToLowerInvariant();
            var exponent = IsZeroDecimalCurrency(currency) ? 0 : 2;
            var amount = session.AmountTotal.Value / (decimal)Math.Pow(10, exponent);

            return new OkObjectResult(new
            {
                paid = true,
                sessionId = session.Id,
                amount,
                currency
            });
        }
        catch (StripeException ex)
        {
            // Don't disclose Stripe's internal error details or whether another session exists.
            _logger.LogWarning(ex, "Stripe Checkout Session verification failed.");
            return new OkObjectResult(new { paid = false });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unexpected Checkout Session verification error.");
            return new ObjectResult(new { error = "Payment verification is temporarily unavailable." })
            { StatusCode = StatusCodes.Status500InternalServerError };
        }
    }

    private static bool IsZeroDecimalCurrency(string currency) => currency is
        "bif" or "clp" or "djf" or "gnf" or "jpy" or "kmf" or "krw" or "mga" or
        "pyg" or "rwf" or "ugx" or "vnd" or "vuv" or "xaf" or "xof" or "xpf";

    private sealed class VerifyCheckoutSessionRequest
    {
        public string? SessionId { get; set; }
    }
}
