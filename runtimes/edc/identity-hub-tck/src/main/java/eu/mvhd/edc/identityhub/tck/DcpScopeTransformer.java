/*
 *  Adapted from TckTransformer in eclipse-edc/IdentityHub
 *  (e2e-tests/tck-tests/presentation, v1.0.0-RC8), Apache License 2.0,
 *  Copyright (c) 2025 Contributors to the Eclipse Foundation.
 */
package eu.mvhd.edc.identityhub.tck;

import org.eclipse.edc.identityhub.spi.transformation.ScopeToCriterionTransformer;
import org.eclipse.edc.spi.query.Criterion;
import org.eclipse.edc.spi.result.Result;

import java.util.List;

import static org.eclipse.edc.spi.result.Result.failure;
import static org.eclipse.edc.spi.result.Result.success;

/**
 * A DCP scope, {@code org.eclipse.dspace.dcp.vc.type:<[context#]type>:<operation>},
 * to the query on the credential store: the type, and the context when the
 * scope names one.
 */
public class DcpScopeTransformer implements ScopeToCriterionTransformer {

    static final String TYPE_OPERAND = "verifiableCredential.credential.type";
    static final String CONTEXT_OPERAND = "verifiableCredential.credential.context";
    static final String ALIAS = "org.eclipse.dspace.dcp.vc.type";
    private static final List<String> OPERATIONS = List.of("read", "*", "all", "write");

    @Override
    public Result<List<Criterion>> transformScope(String scope) {
        if (scope == null) {
            return failure("Scope was null");
        }
        var first = scope.indexOf(':');
        var last = scope.lastIndexOf(':');
        if (first == -1 || first == last) {
            return failure("Scope string has invalid format.");
        }
        var alias = scope.substring(0, first);
        var discriminator = scope.substring(first + 1, last);
        var operation = scope.substring(last + 1);
        if (!ALIAS.equalsIgnoreCase(alias)) {
            return failure("Scope alias MUST be %s but was %s".formatted(ALIAS, alias));
        }
        if (!OPERATIONS.contains(operation)) {
            return failure("Invalid scope operation: " + operation);
        }
        var hash = discriminator.lastIndexOf('#');
        if (hash == -1) {
            return success(List.of(new Criterion(TYPE_OPERAND, "contains", discriminator)));
        }
        return success(List.of(
                new Criterion(CONTEXT_OPERAND, "contains", discriminator.substring(0, hash)),
                new Criterion(TYPE_OPERAND, "contains", discriminator.substring(hash + 1))));
    }
}
