describe('POS Critical Path & UI Ergonomics', () => {
  beforeEach(() => {
    cy.visit('/');
  });

  it('loads the POS application with dark theme and interactive catalog', () => {
    // Assert root element has dark theme class
    cy.get('html').should('have.class', 'dark');

    // Assert main header with branding is visible
    cy.get('h1').contains('Al Jazira').should('be.visible');

    // Assert product search input is accessible
    cy.get('input[placeholder*="Rechercher"]').should('be.visible');
  });

  it('can select product and update cart totals', () => {
    // Search product
    cy.get('input[placeholder*="Rechercher"]').first().type('Javel');

    // Select first product card
    cy.get('.product-card').first().click();

    // If format selection modal opens, click first format option
    cy.get('body').then($body => {
      if ($body.text().includes('Choisir le format')) {
        cy.get('.fixed.inset-0 .cursor-pointer').first().click();
      }
    });

    // Verify cart reflects item
    cy.get('.cart-row', { timeout: 10000 }).should('be.visible');
  });
});
