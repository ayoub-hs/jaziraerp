export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'ERP & POS API',
    version: '1.0.0',
    description: 'RESTful API for the per-install ERP & POS — sales, purchases, stock, documents, tax and offline synchronization.',
    contact: {
      name: 'ERP Support'
    }
  },
  servers: [
    {
      url: '/api',
      description: 'Default API Base'
    }
  ],
  tags: [
    { name: 'Auth', description: 'Authentication, PIN locking, and security setup' },
    { name: 'Catalogue', description: 'Product models and SKUs (strategy B)' },
    { name: 'Bundles', description: 'School supply lists & item bundles (Packs scolaires)' },
    { name: 'Sales', description: 'Checkout, multi-tender payments, and held carts' },
    { name: 'Refunds', description: 'Full and partial counter refunds with tender reversals' },
    { name: 'Customers', description: 'Customer accounts, FIFO debt tickets, and wallet ledger' },
    { name: 'Suppliers', description: 'Suppliers, purchases, and supplier credit' },
    { name: 'Orders', description: 'Client orders, delivery zones, and delivery notes' },
    { name: 'Register', description: 'Cash register sessions and cash in/out tracking' },
    { name: 'Inventory', description: 'Stock tracking, low-stock alerts, and manual adjustments' },
    { name: 'Categories', description: 'Central category management' },
    { name: 'Hardware', description: 'Thermal ESC/POS printer and cash drawer controls' },
    { name: 'System', description: 'Health and version diagnostics' }
  ],
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Health check and server time',
        responses: {
          '200': {
            description: 'Server is healthy',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    status: { type: 'string', example: 'ok' },
                    time: { type: 'string', format: 'date-time' }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/auth/status': {
      get: {
        tags: ['Auth'],
        summary: 'Get authentication and lock state',
        responses: {
          '200': {
            description: 'Current lock status',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    isConfigured: { type: 'boolean' },
                    isLocked: { type: 'boolean' },
                    retryAfterSeconds: { type: 'number' }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/auth/unlock': {
      post: {
        tags: ['Auth'],
        summary: 'Unlock register with 4-digit PIN or master password',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  pin: { type: 'string', example: '1234' },
                  password: { type: 'string' }
                }
              }
            }
          }
        },
        responses: {
          '200': { description: 'Counter unlocked successfully' },
          '401': { description: 'PIN ou mot de passe invalide' },
          '429': { description: 'Trop de tentatives, limite atteinte' }
        }
      }
    },
    '/catalog-v2/products': {
      get: {
        tags: ['Catalogue'],
        summary: 'List product models with their SKUs',
        responses: {
          '200': {
            description: 'Product models and SKUs',
            content: {
              'application/json': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/ProductModel' } }
              }
            }
          }
        }
      }
    },
    '/bundles': {
      get: {
        tags: ['Bundles'],
        summary: 'List active school supply lists / product bundles (Packs scolaires)',
        responses: {
          '200': {
            description: 'List of product bundles with items',
            content: {
              'application/json': {
                schema: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/Bundle' }
                }
              }
            }
          }
        }
      },
      post: {
        tags: ['Bundles'],
        summary: 'Create a new school supply bundle',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateBundleInput' }
            }
          }
        },
        responses: {
          '201': { description: 'Bundle created' }
        }
      }
    },
    '/bundles/{id}': {
      get: {
        tags: ['Bundles'],
        summary: 'Get bundle details with component items',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Bundle' } } } },
          '404': { description: 'Bundle introuvable' }
        }
      },
      put: {
        tags: ['Bundles'],
        summary: 'Update bundle details and component items',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateBundleInput' } } }
        },
        responses: { '200': { description: 'Bundle updated' } }
      },
      delete: {
        tags: ['Bundles'],
        summary: 'Delete or archive a bundle',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Bundle deleted' } }
      }
    },
    '/sales': {
      get: {
        tags: ['Sales'],
        summary: 'List sales transactions',
        parameters: [
          { name: 'startDate', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'endDate', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'customerId', in: 'query', schema: { type: 'string' } }
        ],
        responses: {
          '200': {
            description: 'List of sales',
            content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Sale' } } } }
          }
        }
      },
      post: {
        tags: ['Sales'],
        summary: 'Process a POS sale with split tenders (Cash, Wallet, Credit)',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateSaleInput' } } }
        },
        responses: {
          '201': { description: 'Sale processed', content: { 'application/json': { schema: { $ref: '#/components/schemas/Sale' } } } },
          '400': { description: 'Validation error' }
        }
      }
    },
    '/refunds': {
      get: {
        tags: ['Refunds'],
        summary: 'List refunds history',
        responses: {
          '200': { content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Refund' } } } } }
        }
      },
      post: {
        tags: ['Refunds'],
        summary: 'Process full or partial refund',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateRefundInput' } } }
        },
        responses: {
          '201': { description: 'Refund processed' }
        }
      }
    },
    '/customers': {
      get: {
        tags: ['Customers'],
        summary: 'List customers',
        responses: {
          '200': { content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Customer' } } } } }
        }
      },
      post: {
        tags: ['Customers'],
        summary: 'Create a customer',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateCustomerInput' } } }
        },
        responses: { '201': { description: 'Customer created' } }
      }
    },
    '/customers/{id}/statement': {
      get: {
        tags: ['Customers'],
        summary: 'Get customer running account statement (relevé de compte)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Running ledger statement' }
        }
      }
    },
    '/customers/{id}/payments': {
      post: {
        tags: ['Customers'],
        summary: 'Record debt payment applied in FIFO order to open tickets',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['amount', 'paymentMethod'],
                properties: {
                  amount: { type: 'number', minimum: 0.001 },
                  paymentMethod: { type: 'string', example: 'Cash' },
                  notes: { type: 'string' }
                }
              }
            }
          }
        },
        responses: { '200': { description: 'Payment recorded and allocated' } }
      }
    },
    '/orders': {
      get: {
        tags: ['Orders'],
        summary: 'List client orders with status filter',
        parameters: [{ name: 'status', in: 'query', schema: { type: 'string' } }],
        responses: {
          '200': { content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/ClientOrder' } } } } }
        }
      },
      post: {
        tags: ['Orders'],
        summary: 'Create client order',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateOrderInput' } } }
        },
        responses: { '201': { description: 'Order created' } }
      }
    },
    '/register/current': {
      get: {
        tags: ['Register'],
        summary: 'Get current register session status for active counter',
        parameters: [{ name: 'counter', in: 'query', schema: { type: 'string', default: 'Comptoir' } }],
        responses: {
          '200': { description: 'Active session info or null' }
        }
      }
    },
    '/register/open': {
      post: {
        tags: ['Register'],
        summary: 'Open a new register session with starting cash float',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['openingCash', 'counterName'],
                properties: {
                  openingCash: { type: 'number', minimum: 0 },
                  counterName: { type: 'string', example: 'Comptoir' }
                }
              }
            }
          }
        },
        responses: { '200': { description: 'Session opened' } }
      }
    },
    '/register/close': {
      post: {
        tags: ['Register'],
        summary: 'Close register session and record counted cash difference',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['countedCash'],
                properties: {
                  countedCash: { type: 'number', minimum: 0 },
                  notes: { type: 'string' }
                }
              }
            }
          }
        },
        responses: { '200': { description: 'Session closed' } }
      }
    },
    '/hardware/status': {
      get: {
        tags: ['Hardware'],
        summary: 'Get hardware peripheral connection status',
        responses: {
          '200': {
            description: 'Peripheral status',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    printer: { type: 'object' },
                    drawer: { type: 'object' }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/hardware/drawer/kick': {
      post: {
        tags: ['Hardware'],
        summary: 'Trigger cash drawer opening kick pulse',
        responses: { '200': { description: 'Pulse emitted' } }
      }
    }
  },
  components: {
    schemas: {
      ProductModel: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string', example: 'Savon Liquide' },
          item_type: { type: 'string', enum: ['SIMPLE', 'VARIABLE', 'SERVICE', 'BUNDLE'] },
          stock_role: { type: 'string', nullable: true, enum: ['RAW_MATERIAL', null] },
          active: { type: 'integer', enum: [0, 1] },
          skus: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                product_id: { type: 'string' },
                code: { type: 'string' },
                name: { type: 'string' },
                variant_label: { type: 'string', nullable: true },
                base_uom: { type: 'string' },
                retail_price: { type: 'number' },
                wholesale_price: { type: 'number' },
                track_stock: { type: 'integer', enum: [0, 1] },
                is_sellable: { type: 'integer', enum: [0, 1] },
                stock_policy: { type: 'string', enum: ['ALLOW_NEGATIVE', 'BLOCK'] },
                active: { type: 'integer', enum: [0, 1] }
              }
            }
          }
        }
      },
      Bundle: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string', example: 'Pack Rentrée 5ème Année Primaire' },
          description: { type: 'string', nullable: true },
          price: { type: 'number', example: 48.500 },
          active: { type: 'integer', enum: [0, 1] },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                sku_id: { type: 'string' },
                product_name: { type: 'string' },
                quantity: { type: 'number', example: 2 },
                unit_price: { type: 'number', example: 3.500 }
              }
            }
          }
        }
      },
      CreateBundleInput: {
        type: 'object',
        required: ['name', 'price', 'items'],
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          price: { type: 'number', minimum: 0 },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['sku_id', 'quantity'],
              properties: {
                sku_id: { type: 'string' },
                quantity: { type: 'number', minimum: 1 }
              }
            }
          }
        }
      },
      Sale: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          receipt_number: { type: 'string' },
          date: { type: 'string', format: 'date-time' },
          subtotal_ht: { type: 'number' },
          tva_amount: { type: 'number' },
          total_ttc: { type: 'number' },
          cash_paid: { type: 'number' },
          wallet_paid: { type: 'number' },
          credit_amount: { type: 'number' },
          change_given: { type: 'number' },
          status: { type: 'string', enum: ['COMPLETED', 'PARTIALLY_REFUNDED', 'FULLY_REFUNDED'] },
          items: { type: 'array', items: { type: 'object', properties: { sku_id: { type: 'string' }, quantity: { type: 'number' }, unit_price: { type: 'number' } } } }
        }
      },
      CreateSaleInput: {
        type: 'object',
        required: ['items'],
        properties: {
          session_id: { type: 'string', nullable: true },
          customer_id: { type: 'string', nullable: true },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['sku_id', 'quantity', 'unit_price'],
              properties: {
                sku_id: { type: 'string' },
                uom_id: { type: 'string', nullable: true },
                quantity: { type: 'number' },
                unit_price: { type: 'number' },
                discount_amount: { type: 'number' }
              }
            }
          },
          total_discount: { type: 'number', default: 0 },
          cash_paid: { type: 'number', default: 0 },
          check_paid: { type: 'number', default: 0 },
          card_paid: { type: 'number', default: 0 },
          wallet_paid: { type: 'number', default: 0 },
          credit_amount: { type: 'number', default: 0 }
        }
      },
      Refund: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          refund_number: { type: 'string' },
          sale_id: { type: 'string' },
          date: { type: 'string', format: 'date-time' },
          total_refunded: { type: 'number' },
          reason: { type: 'string' }
        }
      },
      CreateRefundInput: {
        type: 'object',
        required: ['saleId', 'items', 'reason'],
        properties: {
          saleId: { type: 'string' },
          reason: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['saleItemId', 'quantity'],
              properties: {
                saleItemId: { type: 'string' },
                quantity: { type: 'number' }
              }
            }
          }
        }
      },
      Customer: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          phone: { type: 'string' },
          type: { type: 'string', enum: ['RETAIL', 'WHOLESALE', 'RESELLER'] },
          wallet_balance: { type: 'number' },
          outstanding_debt: { type: 'number' }
        }
      },
      CreateCustomerInput: {
        type: 'object',
        required: ['name', 'type'],
        properties: {
          name: { type: 'string' },
          phone: { type: 'string' },
          address: { type: 'string' },
          type: { type: 'string', enum: ['RETAIL', 'WHOLESALE', 'RESELLER'] },
          credit_limit: { type: 'number', nullable: true }
        }
      },
      ClientOrder: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          order_number: { type: 'string' },
          customer_name: { type: 'string' },
          delivery_address: { type: 'string' },
          total_ttc: { type: 'number' },
          status: { type: 'string' }
        }
      },
      CreateOrderInput: {
        type: 'object',
        required: ['customerName', 'customerPhone', 'deliveryAddress', 'deliveryZoneId', 'items'],
        properties: {
          customerName: { type: 'string' },
          customerPhone: { type: 'string' },
          deliveryAddress: { type: 'string' },
          deliveryZoneId: { type: 'string' },
          items: { type: 'array', items: { type: 'object', properties: { sku_id: { type: 'string' }, quantity: { type: 'number' }, unit_price: { type: 'number' } } } }
        }
      }
    }
  }
};
